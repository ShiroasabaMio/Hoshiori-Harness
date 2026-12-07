/** Durable one-time QQ reminders with stable IM operation IDs across retries. */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { SettingsError } from './settings.ts'

const input = z.strictObject({
  chat: z.string().regex(/^friend:[1-9][0-9]{0,19}$/u),
  text: z.string().trim().min(1).max(400),
  due: z.number().int().positive(),
})
const result = z.enum(['confirmed', 'failed', 'uncertain', 'partial'])
type Delivery = z.infer<typeof result>
const item = input.extend({
  id: z.uuid(), account: z.string().regex(/^[1-9][0-9]{0,19}$/u),
  state: z.enum(['pending', 'cancelled', ...result.options]),
})
const file = z.strictObject({ version: z.literal(1), items: z.array(item).max(100) })
type Reminder = z.infer<typeof item>

/** Serialize reminder edits and delivery with the profile-owned file. */
export class OneBotReminders {
  private tail = Promise.resolve()
  private tickPending = false
  private nextDue: number | undefined

  /** @param path - Private settings file within the running profile. */
  constructor(private readonly path: string) {}

  private async read(): Promise<Reminder[]> {
    try {
      return file.parse(JSON.parse(await readFile(this.path, 'utf8'))).items
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
      throw new SettingsError('REMINDER_STORAGE_INVALID', 'The QQ reminder file could not be read.', null, 503)
    }
  }

  private async write(items: Reminder[]): Promise<void> {
    await writeFileAtomic(this.path, JSON.stringify({ version: 1, items }) + '\n', { mode: 0o600 })
    this.nextDue = Math.min(...items.filter(row => row.state === 'pending').map(row => row.due))
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.tail.then(work)
    this.tail = operation.then(() => undefined, () => undefined)
    return operation
  }

  /** @returns Saved reminders after previously submitted work settles. */
  list(): Promise<Reminder[]> { return this.tail.then(() => this.read()) }

  /**
   * Save a future message for the validated owner chat.
   * @param raw - One-time destination, deadline, and plain text.
   * @param account - Active bot account owning the recipient binding.
   * @param admit - Check the current recipient binding.
   * @returns Newly registered reminder.
   */
  create(raw: unknown, account: string, admit: (chat: string) => boolean): Promise<Reminder> {
    const parsed = input.safeParse(raw)
    if (!parsed.success || parsed.data.due <= Date.now()) {
      throw new SettingsError('INVALID_REMINDER', 'Enter a future time, an owner chat, and up to 400 characters.')
    }
    const reminder: Reminder = { ...parsed.data, id: randomUUID(), account, state: 'pending' }
    return this.serialize(async () => {
      if (!admit(reminder.chat)) throw new SettingsError('REMINDER_CHAT_DENIED', 'The destination is not a bound owner private chat.', 'chat', 403)
      const items = await this.read()
      if (items.filter(row => row.state === 'pending').length >= 32) {
        throw new SettingsError('REMINDER_LIMIT', 'There are already 32 pending QQ reminders.')
      }
      const kept = items.filter(row => row.state === 'pending')
        .concat(items.filter(row => row.state !== 'pending').slice(-67))
      await this.write([...kept, reminder])
      return reminder
    })
  }

  /**
   * Cancel a pending reminder.
   * @param id - Saved reminder identity.
   * @returns Updated reminder.
   */
  cancel(id: unknown): Promise<Reminder> {
    return this.serialize(async () => {
      const items = await this.read()
      const row = items.find(entry => entry.id === id)
      if (row === undefined) throw new SettingsError('REMINDER_NOT_FOUND', 'The QQ reminder was not found.', 'id', 404)
      if (row.state === 'pending') {
        row.state = 'cancelled'
        await this.write(items)
      }
      return row
    })
  }

  /**
   * Deliver one due reminder. An offline result leaves it pending.
   * @param deliver - Sender that uses the reminder ID as its durable operation ID.
   * @returns Resolution after any delivery result is saved.
   */
  async tick(deliver: (row: Reminder) => Promise<Delivery | undefined>): Promise<void> {
    if (this.tickPending || (this.nextDue !== undefined && this.nextDue > Date.now())) return
    this.tickPending = true
    try {
      await this.serialize(async () => {
        const items = await this.read()
        const pending = items.filter(entry => entry.state === 'pending').sort((a, b) => a.due - b.due)
        this.nextDue = pending[0]?.due ?? Infinity
        const row = pending[0]
        if (row === undefined || row.due > Date.now()) return
        const state = await deliver(row)
        if (state === undefined) return
        row.state = state
        await this.write(items)
      })
    } finally {
      this.tickPending = false
    }
  }

  /** @returns Resolution after queued writes and delivery have settled. */
  close(): Promise<void> { return this.tail }
}

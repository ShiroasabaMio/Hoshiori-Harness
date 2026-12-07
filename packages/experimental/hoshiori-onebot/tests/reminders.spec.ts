import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { OneBotReminders } from '../src/reminders.ts'

it('keeps a reminder across restart and leaves it pending until its delivery can be confirmed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hoshiori-qq-reminders-'))
  const path = join(root, 'reminders.json')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const first = new OneBotReminders(path)
    const input = { chat: 'friend:123', text: '休息一下', due: Date.now() + 1000 }
    await expect(first.create(input, '999', () => false)).rejects.toMatchObject({ code: 'REMINDER_CHAT_DENIED' })
    const scheduled = await first.create(input, '999', () => true)
    await first.close()
    const restarted = new OneBotReminders(path)
    const deliver = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('confirmed')
    await restarted.tick(deliver)
    expect(deliver).not.toHaveBeenCalled()
    vi.setSystemTime(input.due)
    await restarted.tick(deliver)
    expect(await restarted.list()).toMatchObject([{ state: 'pending', id: scheduled.id }])
    await restarted.tick(deliver)
    await restarted.tick(deliver)
    expect(deliver).toHaveBeenCalledTimes(2)
    expect(deliver.mock.calls.every(([row]) => row.id === scheduled.id)).toBe(true)
    expect(await restarted.list()).toMatchObject([{ state: 'confirmed' }])
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

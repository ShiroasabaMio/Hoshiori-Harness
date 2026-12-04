/** Read-only, fail-closed adapters for the two supported Markdown memory formats. */
import { lstat, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export type MemoryMigrationSource = 'dayweave' | 'legacy-obsidian'
type Kind = 'semantic' | 'episodic' | 'procedural'
export interface MemoryMigrationRecord {
  readonly source: MemoryMigrationSource
  readonly sourceId: string
  readonly kind: Kind
  readonly scope: 'owner' | 'global' | 'relation'
  readonly relationId?: string | null
  readonly content: string
  readonly tags?: readonly string[]
  readonly importance?: number
  readonly createdAt: number
  readonly updatedAt: number
  /** Exclusive instant: a source date valid through today becomes next local midnight. */
  readonly expiresAt?: number | null
  readonly forgotten?: boolean
  readonly topic?: string
  readonly occurredOn?: string
  readonly expiresOn?: string
  readonly sourceType?: string
  readonly sourceState?: string
  readonly sourceRef?: string
  readonly sourceOperationId?: string
  readonly linkedDayweaveId?: string
}

type Skip = 'unrecognized-format' | 'invalid-frontmatter' | 'unsupported-version' | 'invalid-id'
  | 'unsupported-kind' | 'scope-needs-review' | 'invalid-status' | 'invalid-time' | 'empty-content' | 'unreadable'
export type ParsedMigrationRecord =
  | { readonly kind: 'record'; readonly record: MemoryMigrationRecord }
  | { readonly kind: 'skipped'; readonly reason: Skip }

const forgottenContent = '[forgotten]'
const dayweaveId = /^pm_[A-Za-z0-9_-]{4,40}$/u
const safeId = /^[^\u0000-\u001f\u007f]{1,200}$/u
const dayweaveKinds = new Map<string, Kind>([['fact', 'semantic'], ['experience', 'episodic'], ['recent', 'episodic']])
const legacyFolders = new Map<string, Kind>([
  ['\u504f\u597d\u4e0e\u8fb9\u754c', 'procedural'],
  ['\u957f\u671f\u4e8b\u5b9e', 'semantic'],
  ['\u8fd1\u671f\u8fd1\u51b5', 'episodic'],
])
const dayweaveKeys = new Set('dayweave version id title type scope status source created updated occurred expires'.split(' '))
const legacyKeys = new Set('cat_memory id topic status kind confidence created_at updated_at expires_at occurred_at dayweave_id operation_id'.split(' '))
const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/u
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u

const skip = (reason: Skip): ParsedMigrationRecord => ({ kind: 'skipped', reason })
const row = (record: MemoryMigrationRecord): ParsedMigrationRecord => ({ kind: 'record', record })

function unquote(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value)
      if (typeof parsed === 'string') return parsed
    } catch { /* Older writers accepted a literal pair of quotes. */ }
    return value.slice(1, -1)
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/gu, "'")
  return value
}

function frontmatter(raw: string, keys: ReadonlySet<string>): {
  fields: Map<string, string>
  body: string
  duplicate: boolean
} | undefined {
  const lines = raw.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n').split('\n')
  if (lines[0] !== '---') return
  const stop = lines.indexOf('---', 1)
  if (stop < 0) return
  const fields = new Map<string, string>()
  let duplicate = false
  for (const line of lines.slice(1, stop)) {
    const field = /^([\w-]+):(.*)$/u.exec(line)
    const key = field?.[1]
    const rawValue = field?.[2]
    if (key === undefined || rawValue === undefined || !keys.has(key)) continue
    if (fields.has(key)) duplicate = true
    else fields.set(key, unquote(rawValue))
  }
  return { fields, body: lines.slice(stop + 1).join('\n').trim(), duplicate }
}

function dateParts(value: string): readonly [number, number, number] | undefined {
  const part = dateOnly.exec(value)
  if (!part) return
  const y = Number(part[1]); const m = Number(part[2]); const d = Number(part[3])
  if (y < 100 || m < 1 || m > 12 || d < 1 || d > 31) return
  const check = new Date(Date.UTC(y, m - 1, d))
  if (check.getUTCMonth() === m - 1 && check.getUTCDate() === d) return [y, m, d]
}

function nextLocalMidnight(parts: readonly [number, number, number]): number {
  return new Date(parts[0], parts[1] - 1, parts[2] + 1).valueOf()
}

function time(value: string | undefined): number | undefined {
  if (!value || !instant.test(value) || dateParts(value.slice(0, 10)) === undefined) return
  const ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

function times(fields: ReadonlyMap<string, string>, createdKey: string, updatedKey: string, fallbackMs: number) {
  const createdValue = fields.get(createdKey)
  const updatedValue = fields.get(updatedKey)
  const created = time(createdValue); const updated = time(updatedValue)
  if ((created === undefined && createdValue) || (updated === undefined && updatedValue)) return
  // A file mtime fallback is stable across previews; direct parser callers can inject one.
  const createdAt = created ?? updated ?? fallbackMs
  const updatedAt = updated ?? created ?? fallbackMs
  if (!Number.isSafeInteger(createdAt) || !Number.isSafeInteger(updatedAt) || createdAt < 0 || updatedAt < 0) return
  return { createdAt, updatedAt }
}

export interface ParseDayweaveMemoryOptions {
  readonly fallbackMs?: number
  readonly forgottenAt?: ReadonlyMap<string, number>
}

export function parseDayweaveMemory(raw: string, options: ParseDayweaveMemoryOptions = {}): ParsedMigrationRecord {
  const doc = frontmatter(raw, dayweaveKeys)
  if (doc?.fields.get('dayweave') !== 'memory') return skip('unrecognized-format')
  if (doc.duplicate) return skip('invalid-frontmatter')
  const f = doc.fields
  if ((f.get('version') ?? '1') !== '1') return skip('unsupported-version')
  const id = f.get('id')
  if (!id || !dayweaveId.test(id)) return skip('invalid-id')
  const scope = f.get('scope')
  // Dayweave shared means the old Cat consumer may recall it, not all Core groups.
  if (scope !== 'private') return skip('scope-needs-review')
  const sourceType = f.get('type') ?? ''
  const kind = dayweaveKinds.get(sourceType)
  if (kind === undefined) return skip('unsupported-kind')
  const originalStatus = f.get('status') ?? 'active'
  if (originalStatus !== 'active' && originalStatus !== 'forgotten') return skip('invalid-status')
  const provenance = f.get('source') ?? 'manual'
  if (provenance !== 'manual' && provenance !== 'edited') return skip('invalid-frontmatter')
  const timestamps = times(f, 'created', 'updated', options.fallbackMs ?? 0)
  if (timestamps === undefined) return skip('invalid-time')
  const occurredOn = f.get('occurred') || undefined
  const expiresOn = f.get('expires') || undefined
  const expiry = expiresOn ? dateParts(expiresOn) : undefined
  if ((occurredOn && !dateParts(occurredOn)) || (expiresOn && !expiry)) return skip('invalid-time')
  const ledgerTime = options.forgottenAt?.get(id)
  const forgotten = originalStatus === 'forgotten' || ledgerTime !== undefined
  const title = f.get('title')?.trim()
  const content = forgotten ? forgottenContent : doc.body || title
  if (!content) return skip('empty-content')
  return row({
    source: 'dayweave', sourceId: id, kind, scope: 'owner', relationId: null, content,
    ...timestamps, updatedAt: Math.max(timestamps.updatedAt, ledgerTime ?? 0),
    expiresAt: expiry ? nextLocalMidnight(expiry) : null,
    forgotten, sourceType, sourceState: forgotten ? 'forgotten' : originalStatus,
    tags: ['dayweave', provenance],
    ...(occurredOn ? { occurredOn } : {}),
    ...(expiresOn ? { expiresOn } : {}),
    ...(title && !forgotten ? { topic: title } : {}),
  })
}

export function parseLegacyObsidianMemory(raw: string, relativePath: string, fallbackMs = 0): ParsedMigrationRecord {
  const doc = frontmatter(raw, legacyKeys)
  if (!doc?.fields.has('cat_memory')) return skip('unrecognized-format')
  if (doc.fields.get('cat_memory') !== 'v1') return skip('unsupported-version')
  if (doc.duplicate) return skip('invalid-frontmatter')
  const f = doc.fields
  const parts = relativePath.replace(/\\/gu, '/').split('/')
  const folder = parts.length === 2 ? (parts[0] ?? '') : ''
  const kind = legacyFolders.get(folder)
  if (kind === undefined) return skip('unsupported-kind')
  const id = f.get('id') || parts[1]?.replace(/\.md$/iu, '')
  if (!id || !safeId.test(id)) return skip('invalid-id')
  const status = f.get('status') || 'active'
  if (!['active', 'forgotten', 'archived', 'expired', 'deleted', 'superseded'].includes(status)) return skip('invalid-status')
  const forgotten = ['forgotten', 'archived', 'deleted', 'superseded'].includes(status)
  const timestamps = times(f, 'created_at', 'updated_at', fallbackMs)
  if (!timestamps) return skip('invalid-time')
  const expires = f.get('expires_at') || undefined
  const dateExpiry = expires && dateParts(expires)
  const expiresAt = expires ? (dateExpiry ? nextLocalMidnight(dateExpiry) : time(expires)) : null
  if (expires && expiresAt === undefined) return skip('invalid-time')
  const topic = f.get('topic')?.trim()
  const body = doc.body.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#') && !line.startsWith('>')).join(' ')
  const content = forgotten ? forgottenContent : body || topic
  if (!content) return skip('empty-content')
  const confidence = f.get('confidence')
  const numericConfidence = confidence ? Number(confidence) : NaN
  const importance = Number.isFinite(numericConfidence) && numericConfidence >= 0 && numericConfidence <= 1
    ? numericConfidence : kind === 'procedural' ? 0.9 : kind === 'semantic' ? 0.85 : 0.75
  const sourceOperationId = f.get('operation_id')
  const linked = f.get('dayweave_id')
  return row({
    source: 'legacy-obsidian', sourceId: id, kind, scope: 'owner', relationId: null, content,
    ...timestamps, expiresAt: status === 'expired' ? Math.min(expiresAt ?? timestamps.updatedAt, timestamps.updatedAt) : expiresAt ?? null,
    importance, forgotten, sourceType: f.get('kind') || kind, sourceState: status, tags: ['legacy-obsidian'],
    ...(dateExpiry && expires ? { expiresOn: expires } : {}),
    ...(topic && !forgotten ? { topic } : {}),
    ...(sourceOperationId && safeId.test(sourceOperationId) ? { sourceOperationId } : {}),
    ...(linked && dayweaveId.test(linked) ? { linkedDayweaveId: linked } : {}),
  })
}

/** Fail closed if an explicitly selected ledger cannot be decoded. */
export function parseDayweaveForgottenLedger(raw: string): ReadonlyMap<string, number> {
  const value: unknown = JSON.parse(raw.replace(/^\uFEFF/u, ''))
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('ids' in value) || !value.ids
    || typeof value.ids !== 'object' || Array.isArray(value.ids)) throw new Error('Invalid Dayweave forgotten ledger.')
  const result = new Map<string, number>()
  for (const [id, entry] of Object.entries(value.ids)) {
    if (!dayweaveId.test(id) || !entry || typeof entry !== 'object') throw new Error('Invalid Dayweave forgotten ledger entry.')
    const at = time(typeof entry.forgottenAt === 'string' ? entry.forgottenAt : undefined)
    if (at === undefined) throw new Error('Invalid Dayweave forgotten ledger timestamp.')
    result.set(id, at)
  }
  return result
}

const maxFileBytes = 2 * 1024 * 1024
const maxFiles = 10_000

async function safeRead(file: string): Promise<{ raw: string; mtimeMs: number }> {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxFileBytes) throw new Error('Invalid migration source file.')
  const bytes = await readFile(file)
  if (bytes.length > maxFileBytes) throw new Error('Migration source file exceeds the size limit.')
  return { raw: bytes.toString('utf8'), mtimeMs: Math.trunc(stat.mtimeMs) }
}

export interface ReadMemoryMigrationOptions {
  /** Selected local app-data ledger, never implicitly guessed. Omit for source-only preview. */
  readonly dayweaveForgottenFile?: string
}

export interface MemoryMigrationScan {
  readonly records: readonly MemoryMigrationRecord[]
  readonly skipped: number
  readonly skippedByReason: Readonly<Partial<Record<Skip, number>>>
  readonly forgottenLedger: 'not-applicable' | 'not-checked' | 'verified'
}

/** Scan only configured roots; never writes source files or follows directory links. */
export async function readMemoryMigrationSource(
  source: MemoryMigrationSource, root: string, options: ReadMemoryMigrationOptions = {},
): Promise<MemoryMigrationScan> {
  if (!isAbsolute(root)) throw new Error('An absolute migration source directory is required.')
  const rootStat = await lstat(root)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Invalid migration source directory.')
  const ledgerFile = source === 'dayweave' ? options.dayweaveForgottenFile : undefined
  if (ledgerFile !== undefined && !isAbsolute(ledgerFile)) throw new Error('An absolute Dayweave forgotten ledger path is required.')
  const forgottenAt = ledgerFile === undefined ? undefined : parseDayweaveForgottenLedger((await safeRead(ledgerFile)).raw)
  const records: MemoryMigrationRecord[] = []
  const ids = new Set<string>()
  const skippedByReason: Partial<Record<Skip, number>> = {}
  let scanned = 0
  let skipped = 0
  const count = (reason: Skip) => { skipped++; skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1 }
  for (const folder of source === 'dayweave' ? [''] : legacyFolders.keys()) {
    const directory = join(root, folder)
    if (folder) {
      const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })
      if (!info) continue
      if (!info.isDirectory() || info.isSymbolicLink()) { count('unreadable'); continue }
    }
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    for (const entry of entries) {
      if (!entry.name.toLowerCase().endsWith('.md')) continue
      if (++scanned > maxFiles) throw new Error('Migration source exceeds the file count limit.')
      if (!entry.isFile() || entry.isSymbolicLink()) { count('unreadable'); continue }
      let file: { raw: string; mtimeMs: number }
      try { file = await safeRead(join(directory, entry.name)) } catch { count('unreadable'); continue }
      const result = source === 'dayweave'
        ? parseDayweaveMemory(file.raw, { fallbackMs: file.mtimeMs, ...(forgottenAt ? { forgottenAt } : {}) })
        : parseLegacyObsidianMemory(file.raw, folder + '/' + entry.name, file.mtimeMs)
      if (result.kind === 'skipped') { count(result.reason); continue }
      records.push(result.record.forgotten ? result.record : {
        ...result.record, sourceRef: folder ? folder + '/' + entry.name : entry.name,
      })
      ids.add(result.record.sourceId)
    }
  }
  for (const [id, at] of forgottenAt ?? []) {
    if (ids.has(id)) continue
    records.push({
      source: 'dayweave', sourceId: id, kind: 'semantic', scope: 'owner', relationId: null, content: forgottenContent,
      createdAt: at, updatedAt: at, forgotten: true, expiresAt: null, sourceState: 'forgotten', tags: ['dayweave'],
    })
  }
  return { records, skipped, skippedByReason, forgottenLedger: source === 'legacy-obsidian' ? 'not-applicable' : forgottenAt ? 'verified' : 'not-checked' }
}

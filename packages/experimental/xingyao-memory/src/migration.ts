/** Normalized migration contract and deterministic, content-free preview. */
import { createHash } from 'node:crypto'
import { z } from 'zod'

const date = z.number().int().min(0).max(8_640_000_000_000_000)
export const importedMemory = z.strictObject({
  source: z.enum(['dayweave', 'legacy-obsidian']),
  sourceId: z.string().trim().min(1).max(256),
  kind: z.enum(['episodic', 'semantic', 'procedural']),
  scope: z.enum(['owner', 'global', 'relation']),
  relationId: z.string().trim().min(1).max(256).nullable().optional(),
  content: z.string().max(32_000),
  tags: z.array(z.string().trim().min(1).max(200)).max(40).readonly().optional(),
  importance: z.number().min(0).max(1).optional(),
  createdAt: date,
  updatedAt: date,
  expiresAt: date.nullable().optional(),
  forgotten: z.boolean().optional(),
  topic: z.string().trim().max(500).optional(),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(),
  sourceType: z.string().max(100).optional(),
  sourceState: z.string().max(100).optional(),
  sourceRef: z.string().max(512).optional(),
  sourceOperationId: z.string().max(256).optional(),
  linkedDayweaveId: z.string().max(256).optional(),
}).refine(row => (row.scope === 'relation') === (row.relationId != null)
  && (row.forgotten === true || row.content.trim() !== '') && row.updatedAt >= row.createdAt)

export const migrationInput = z.strictObject({
  action: z.enum(['preview', 'apply']),
  records: z.array(importedMemory).max(3_000),
  skipped: z.number().int().nonnegative().max(100_000).default(0),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
})
export type ImportedMemory = z.infer<typeof importedMemory>
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
export const legacyMirrorId = (id: string) => 'obsidian:cm_' + digest(id).slice(0, 8)
export const sourceMemoryId = (row: Pick<ImportedMemory, 'source' | 'sourceId'>) =>
  row.source === 'legacy-obsidian' ? 'obsidian:' + row.sourceId : 'import:dayweave:' + digest(row.sourceId)
export const idempotentMemoryId = (requestId: string) => 'native:' + digest(requestId)

interface ExistingRow {
  readonly id: string
  readonly content: string
  readonly scope: string
  readonly relationId: string | null
  readonly topic?: string | undefined
  readonly forgotten?: boolean | undefined
  readonly revision?: number | undefined
  readonly updatedAt: number
}

function topicTokens(value: string): ReadonlySet<string> {
  const tokens = normalize(value).match(/[a-z0-9]+|\p{Script=Han}+/gu) ?? []
  return new Set(tokens.flatMap(token => /\p{Script=Han}/u.test(token)
    ? Array.from(token).slice(1).map((char, index) => [...token][index] + char)
    : [token]))
}

function similarTopics(a: string, b: string): boolean {
  if (a === b) return true
  const left = topicTokens(a)
  const right = topicTokens(b)
  let common = 0
  for (const token of left) if (right.has(token)) common++
  return common >= 3 && common / (left.size + right.size - common) >= 0.7
}

export interface MigrationSummary {
  readonly added: number
  readonly duplicate: number
  readonly conflicts: number
  readonly expired: number
  readonly forgotten: number
  readonly skipped: number
  readonly conflictIds: readonly string[]
  readonly fingerprint: string
}

export function planMemoryMigration(
  input: readonly ImportedMemory[],
  existing: readonly ExistingRow[],
  skipped: number,
  now: number,
): { readonly additions: readonly ImportedMemory[]; readonly summary: MigrationSummary } {
  const keyed = new Map(existing.map(row => [row.id, row]))
  const mirror = new Map(existing.map(row => [legacyMirrorId(row.id), row]))
  const overlaps = new Map<string, Array<{ id: string; text: string; topic: string }>>()
  const bySource = new Map<string, Map<string, ImportedMemory>>()
  const conflicts = new Set<string>()
  const additions: ImportedMemory[] = []
  let duplicate = 0
  let expired = 0
  let forgotten = 0
  const topicKey = (row: { scope: string; relationId?: string | null | undefined }) => JSON.stringify([row.scope, row.relationId ?? null])
  const topicLabel = (row: { topic?: string | undefined; content: string }) => {
    const label = row.topic ?? row.content.match(/^([^：:\n]{2,80})[：:]/u)?.[1]
    return label === undefined ? undefined : normalize(label)
  }
  for (const row of existing) {
    const key = topicKey(row)
    const topic = topicLabel(row)
    if (topic && !row.forgotten) {
      const entries = overlaps.get(key) ?? []
      entries.push({ id: row.id, text: normalize(row.content), topic })
      overlaps.set(key, entries)
    }
  }
  for (const row of input) {
    const id = sourceMemoryId(row)
    if (row.expiresAt != null && row.expiresAt <= now) expired++
    if (row.forgotten) forgotten++
    const group = bySource.get(id) ?? new Map()
    const rowKey = JSON.stringify(row)
    if (group.has(rowKey)) duplicate++
    group.set(rowKey, row)
    bySource.set(id, group)
  }
  for (const [id, group] of bySource) {
    const before = keyed.get(id) ?? mirror.get(id)
    if (group.size !== 1) {
      conflicts.add(id)
      continue
    }
    const row = group.values().next().value
    if (row === undefined) continue
    if (before !== undefined) {
      duplicate++
      if (!before.forgotten && (row.forgotten || normalize(before.content) !== normalize(row.content))) conflicts.add(id)
      continue
    }
    const key = topicKey(row)
    const topic = row.forgotten ? undefined : topicLabel(row)
    if (topic) {
      const entries = overlaps.get(key) ?? []
      const text = normalize(row.content)
      for (const entry of entries) {
        if (entry.text !== text && similarTopics(entry.topic, topic)) { conflicts.add(entry.id); conflicts.add(id) }
      }
      entries.push({ id, text, topic })
      overlaps.set(key, entries)
    }
    additions.push(row)
  }
  const fingerprint = digest(JSON.stringify([
    input, skipped, additions.map(sourceMemoryId), [...conflicts].sort(), expired, forgotten,
    existing.map(({ id, revision, updatedAt }) => [id, revision ?? 0, updatedAt]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]))
  return { additions, summary: {
    added: additions.length, duplicate, conflicts: conflicts.size, expired, forgotten, skipped,
    conflictIds: [...conflicts].sort(), fingerprint,
  } }
}

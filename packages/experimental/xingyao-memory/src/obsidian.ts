/** Read-only/append-only Obsidian `cat_memory: v1` bridge for Xingyao Memory. */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MemoryId, MemoryKind, MemoryRecord } from './types.ts'

interface SubdirRule {
  readonly folder: string
  readonly kind: MemoryKind
  readonly importance: number
}

const READ_SUBDIRS: readonly SubdirRule[] = [
  { folder: '偏好与边界', kind: 'procedural', importance: 0.9 },
  { folder: '长期事实', kind: 'semantic', importance: 0.85 },
  { folder: '近期近况', kind: 'episodic', importance: 0.75 },
]

interface ParsedFrontmatter {
  readonly fields: ReadonlyMap<string, string>
  readonly body: string
}

function parseFrontmatter(raw: string): ParsedFrontmatter {
  const fields = new Map<string, string>()
  const normalized = raw.replace(/\r\n/gu, '\n')
  if (!normalized.startsWith('---\n')) return { fields, body: normalized }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) return { fields, body: normalized }
  const header = normalized.slice(4, end)
  for (const line of header.split('\n')) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim().replace(/^["']|["']$/gu, '')
    if (key !== '') fields.set(key, value)
  }
  return { fields, body: normalized.slice(end + 5) }
}

function extractBodySummary(body: string, topic: string): string {
  const lines = body
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#') && !line.startsWith('>'))
  const summary = lines.join(' ').replace(/\s+/gu, ' ').trim()
  if (summary === '') return topic
  if (topic === '' || summary.startsWith(topic)) return summary
  return `【${topic}】${summary}`
}

function parseTimestamp(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * Load active `cat_memory: v1` notes from the Obsidian memory vault as owner-scoped records.
 * Skips `记忆总览.md` and `对话归档/` and never mutates existing files.
 * @param obsidianDir - Root directory of the Obsidian cat-memory library.
 * @returns frozen memory records ready for synchronous recall.
 */
export function loadObsidianMemories(obsidianDir: string): readonly MemoryRecord[] {
  if (!existsSync(obsidianDir)) return []
  const records: MemoryRecord[] = []
  const now = Date.now()
  for (const rule of READ_SUBDIRS) {
    const dirPath = join(obsidianDir, rule.folder)
    if (!existsSync(dirPath)) continue
    let entries: string[]
    try {
      entries = readdirSync(dirPath).filter(name => name.endsWith('.md')).sort()
    } catch {
      continue
    }
    for (const file of entries) {
      let raw: string
      try {
        raw = readFileSync(join(dirPath, file), 'utf8')
      } catch {
        continue
      }
      const { fields, body } = parseFrontmatter(raw)
      const status = fields.get('status')
      if (status !== undefined && status !== '' && status !== 'active') continue
      const topic = fields.get('topic') ?? basename(file, '.md').replace(/-[0-9a-zA-Z]{6,12}$/u, '')
      const content = extractBodySummary(body, topic)
      if (content === '') continue
      const rawId = fields.get('id') || basename(file, '.md')
      const confidence = Number(fields.get('confidence'))
      const importance = Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
        ? Math.max(rule.importance * 0.8, Math.min(1, confidence))
        : rule.importance
      const createdAt = parseTimestamp(fields.get('created_at'), now)
      const updatedAt = parseTimestamp(fields.get('updated_at'), createdAt)
      records.push(Object.freeze({
        id: brandString<MemoryId>(`obsidian:${rawId}`),
        kind: rule.kind,
        scope: 'owner',
        relationId: null,
        content,
        tags: Object.freeze(['obsidian', rule.folder]),
        importance,
        sourceChannel: 'manual',
        sourceSessionId: null,
        createdAt,
        updatedAt,
        archived: false,
      }))
    }
  }
  return Object.freeze(records)
}

/**
 * Watch the Obsidian memory subdirectories and invoke `onReload` when notes change.
 * @param obsidianDir - Root directory of the Obsidian cat-memory library.
 * @param onReload - Callback receiving the refreshed memory snapshot.
 * @param debounceMs - Debounce window in milliseconds.
 * @returns disposer closing all filesystem watchers and pending timers.
 */
export function watchObsidianMemories(
  obsidianDir: string,
  onReload: (records: readonly MemoryRecord[]) => void,
  debounceMs = 250,
): () => void {
  const watchers: FSWatcher[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      onReload(loadObsidianMemories(obsidianDir))
    }, debounceMs)
  }
  for (const rule of READ_SUBDIRS) {
    const dirPath = join(obsidianDir, rule.folder)
    if (!existsSync(dirPath)) continue
    try {
      watchers.push(watch(dirPath, () => { schedule() }))
    } catch {
      // Ignore transient watch errors on missing or inaccessible folders.
    }
  }
  return () => {
    if (timer !== undefined) clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
    watchers.length = 0
  }
}

function sanitizeTitle(text: string): string {
  const cleaned = text
    .replace(/[\\/:*?"<>|\r\n]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return (cleaned.slice(0, 18) || '记忆条目').trim()
}

/**
 * Append a new `cat_memory: v1` note to `长期事实/` or `近期近况/` without overwriting existing files.
 * Never modifies `记忆总览.md`, `对话归档/`, or `偏好与边界/`.
 * @param obsidianDir - Root directory of the Obsidian cat-memory library.
 * @param record - Committed owner-scoped memory record.
 * @returns written file path, or undefined when skipped by policy.
 */
export async function writeObsidianMemory(
  obsidianDir: string,
  record: MemoryRecord,
): Promise<string | undefined> {
  if (record.scope !== 'owner' || record.archived) return undefined
  if (record.kind !== 'semantic' && record.kind !== 'episodic') return undefined
  const subdir = record.kind === 'semantic' ? '长期事实' : '近期近况'
  const catKind = record.kind === 'semantic' ? 'long_fact' : 'recent'
  const shortId = createHash('sha256').update(record.id).digest('hex').slice(0, 8)
  const topic = sanitizeTitle(record.content)
  const targetDir = join(obsidianDir, subdir)
  await mkdir(targetDir, { recursive: true })
  const filePath = join(targetDir, `${topic}-${shortId}.md`)
  const iso = new Date(record.updatedAt).toISOString()
  const markdown = [
    '---',
    'cat_memory: v1',
    `id: cm_${shortId}`,
    `kind: ${catKind}`,
    `topic: ${topic}`,
    'status: active',
    'basis: explicit',
    `confidence: ${String(record.importance)}`,
    `created_at: "${iso}"`,
    `updated_at: "${iso}"`,
    'expires_at: ""',
    'dayweave_sync: skip',
    'dayweave_id: ""',
    `operation_id: cm-hoshiori-${shortId}`,
    'source_hashes: []',
    '---',
    '',
    `# ${topic}`,
    '',
    record.content,
    '',
    `> 原话依据：于 ${iso.slice(0, 10)} 由 Hoshiori (${record.sourceChannel}) 记录同步。`,
    '',
  ].join('\n')
  try {
    await writeFile(filePath, markdown, { encoding: 'utf8', flag: 'wx' })
    return filePath
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined
    throw error
  }
}

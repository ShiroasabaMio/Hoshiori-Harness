/** Synchronous memory selection for a frozen subject snapshot. */

import type { SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import { cosineSimilarity, scoreLexicalRelevance, tokenizeHybrid } from './rag.ts'
import type { MemoryRecord } from './types.ts'

/** Default 30-day TTL for relation-scoped (e.g. group chat) episodic memories. */
export const DEFAULT_RELATION_EPISODIC_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Limits on the number of entries and UTF-16 length of the entire recall text. */
export interface MemoryRecallOptions {
  readonly maxItems?: number
  readonly maxChars?: number
  /** Current timestamp in Unix ms used for TTL evaluation. Defaults to `Date.now()`. */
  readonly now?: number
  /** TTL for `relation`-scoped `episodic` memories. Set `0` to disable expiry. Defaults to 30 days. */
  readonly relationEpisodicTtlMs?: number
  /** Latest user message text in the session for hybrid BM25 + vector RAG ranking. */
  readonly queryText?: string | undefined
  /** Whether local lexical BM25 scoring is active when `queryText` is present. Defaults to `true`. */
  readonly lexicalEnabled?: boolean | undefined
  /** Optional pre-warmed query embedding vector for semantic cosine similarity. */
  readonly queryVector?: readonly number[] | undefined
  /** Optional lookup returning a cached embedding vector for a memory record. */
  readonly getMemoryVector?: ((record: MemoryRecord) => readonly number[] | undefined) | undefined
  /** Weight of vector cosine similarity when vectors are present. Defaults to `0.6`. */
  readonly vectorWeight?: number | undefined
  /** Weight of lexical relevance when vectors are present. Defaults to `0.25`. */
  readonly lexicalWeight?: number | undefined
}

/**
 * Sort memories by descending importance, then descending update time.
 * @param left - First memory.
 * @param right - Second memory.
 * @returns a sort comparator result.
 */
export function compareMemories(left: MemoryRecord, right: MemoryRecord): number {
  return right.importance - left.importance || right.updatedAt - left.updatedAt
}

export function isGroupSource(attribution: SubjectSnapshot['attribution']): boolean {
  return attribution.kind === 'external'
    && attribution.identity.channel === 'onebot11'
    && attribution.identity.externalUserId.startsWith('group:')
}

function visible(record: MemoryRecord, snapshot: SubjectSnapshot): boolean {
  if (record.scope === 'global') return true
  if (record.scope === 'owner') {
    // Group chats NEVER see owner private memories regardless of editable relation roles.
    if (isGroupSource(snapshot.attribution)) return false
    return snapshot.relation?.role === 'owner'
  }
  return snapshot.relation !== undefined && record.relationId === snapshot.relation.relationId
}

function expired(record: MemoryRecord, now: number, relationEpisodicTtlMs: number): boolean {
  if (relationEpisodicTtlMs <= 0) return false
  if (record.scope !== 'relation' || record.kind !== 'episodic') return false
  return now - record.updatedAt > relationEpisodicTtlMs
}

/**
 * Format the highest-ranked visible, active memories that fit the prompt budget.
 * @param records - Committed records in any order.
 * @param snapshot - Frozen turn audience.
 * @param options - Override the default 12 entries and 1600 characters.
 * @returns recall text, or undefined when no entry fits.
 */
export function selectMemoriesForSnapshot(
  records: readonly MemoryRecord[],
  snapshot: SubjectSnapshot,
  options: MemoryRecallOptions = {},
): string | undefined {
  if (snapshot.conflict) return undefined
  const {
    maxItems = 12,
    maxChars = 1600,
    now = Date.now(),
    relationEpisodicTtlMs = DEFAULT_RELATION_EPISODIC_TTL_MS,
    queryText,
    lexicalEnabled = true,
    queryVector,
    getMemoryVector,
    vectorWeight = 0.6,
    lexicalWeight = 0.25,
  } = options
  const visibleActive = records.filter(record =>
    !record.archived
    && !record.forgotten
    && (record.expiresAt == null || record.expiresAt > now)
    && visible(record, snapshot)
    && !expired(record, now, relationEpisodicTtlMs),
  )
  const trimmedQuery = queryText?.trim() ?? ''
  const queryTokens = lexicalEnabled && trimmedQuery.length > 0 ? tokenizeHybrid(trimmedQuery) : []
  const useHybrid = queryTokens.length > 0 || (queryVector !== undefined && getMemoryVector !== undefined)

  let ranked: MemoryRecord[]
  if (!useHybrid) {
    ranked = [...visibleActive].sort(compareMemories)
  } else {
    const scored = visibleActive.map((record) => {
      const recency = Math.exp(-Math.max(0, now - record.updatedAt) / (60 * 24 * 60 * 60 * 1000))
      const taggedRecord = record.topic ? { ...record, tags: [...record.tags, record.topic] } : record
      const lex = queryTokens.length > 0 ? scoreLexicalRelevance(queryTokens, taggedRecord) : 0
      const memVec = queryVector !== undefined && getMemoryVector !== undefined ? getMemoryVector(record) : undefined
      const vec = queryVector !== undefined && memVec !== undefined ? cosineSimilarity(queryVector, memVec) : undefined
      const score = vec !== undefined
        ? vectorWeight * vec + lexicalWeight * lex + 0.12 * record.importance + 0.03 * recency
        : 0.65 * lex + 0.25 * record.importance + 0.10 * recency
      return { record, score }
    })
    scored.sort((a, b) => (b.score - a.score) || compareMemories(a.record, b.record))
    ranked = scored.map(item => item.record)
  }
  const heading = '长期记忆'
  const lines = [heading]
  let length = heading.length
  for (const record of ranked) {
    if (lines.length - 1 >= Math.floor(maxItems)) break
    const line = `- [${record.kind}] ${record.content.replace(/\s+/gu, ' ')}`
    if (!(length + line.length + 1 <= maxChars)) continue
    lines.push(line)
    length += line.length + 1
  }
  return lines.length > 1 ? lines.join('\n') : undefined
}

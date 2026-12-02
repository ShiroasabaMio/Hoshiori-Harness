/** Synchronous memory selection for a frozen subject snapshot. */

import type { SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { MemoryRecord } from './types.ts'

/** Limits on the number of entries and UTF-16 length of the entire recall text. */
export interface MemoryRecallOptions {
  readonly maxItems?: number
  readonly maxChars?: number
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

function visible(record: MemoryRecord, relation: SubjectSnapshot['relation']): boolean {
  return record.scope === 'global'
    || (record.scope === 'owner' && relation?.role === 'owner')
    || (record.scope === 'relation' && relation !== undefined && record.relationId === relation.relationId)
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
  const { maxItems = 12, maxChars = 1600 } = options
  const ranked = records.filter(record => !record.archived && visible(record, snapshot.relation)).sort(compareMemories)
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

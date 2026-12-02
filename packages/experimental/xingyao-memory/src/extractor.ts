/** Deterministic extraction of explicit user memories. */

import type { SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { MemoryInput, MemoryKind } from './types.ts'

const remember = /^(?:请\s*)?记住\s*[：:,，]?\s*|^(?:please\s+)?remember\b(?:\s+that\b)?\s*[:：,，]?\s*/iu
const preference = /^(?:我\s*(?:喜欢|不喜欢|更喜欢|偏好|希望)|以后\s*(?:都|请)|从今以后|i\s+(?:like|dislike|love|prefer)\b|(?:from now on|in the future)\b)/iu
const fact = /^(?:我的[^。！？\n]+?是\s*\S|我是\s*\S|my\s+.+?\s+is\s+\S|i\s+(?:am|have|live in|work at)\s+\S|i['’]m\s+\S)/iu

/**
 * Derive a comparison key for memory content.
 * @param content - Memory content.
 * @returns lowercase text with whitespace runs collapsed.
 */
export function normalizeMemoryContent(content: string): string {
  return content.trim().replace(/\s+/gu, ' ').toLowerCase()
}

function messageBodies(text: string): string[] {
  const messages = [...text.matchAll(/<im-message\b([^>]*)>([\s\S]*?)<\/im-message>/giu)]
  if (messages.length === 0) return [text]
  return messages.flatMap(([, attributes, body]) => /(?:^|\s)self="true"/iu.test(attributes ?? '')
    ? []
    : [(body ?? '').replace(/&lt;/gu, '<').replace(/&amp;/gu, '&')])
}

function classify(content: string): MemoryKind | undefined {
  if (preference.test(content)) return 'procedural'
  if (fact.test(content)) return 'semantic'
  return undefined
}

/**
 * Extract distinct explicit memories for a known subject.
 * @param userTexts - User text blocks, optionally formatted as IM messages.
 * @param snapshot - Frozen subject context.
 * @returns candidates with the subject's default audience and source.
 */
export function extractExplicitMemories(userTexts: readonly string[], snapshot: SubjectSnapshot): MemoryInput[] {
  const { relation } = snapshot
  if (relation === undefined || snapshot.conflict) return []
  const seen = new Set<string>()
  const candidates: MemoryInput[] = []
  for (const text of userTexts.flatMap(messageBodies)) {
    const body = text.trim()
    const content = body.replace(remember, '').trim()
    const kind = classify(content) ?? (content !== body ? 'episodic' : undefined)
    if (kind === undefined || !/[\p{L}\p{N}]/u.test(content)) continue
    const key = normalizeMemoryContent(content)
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({
      kind,
      scope: relation.role === 'owner' ? 'owner' : 'relation',
      relationId: relation.role === 'owner' ? null : relation.relationId,
      content,
      sourceChannel: relation.channel,
      sourceSessionId: snapshot.sessionId,
    })
  }
  return candidates
}

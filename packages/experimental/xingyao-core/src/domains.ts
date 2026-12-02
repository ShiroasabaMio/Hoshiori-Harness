/** Durable schemas and keys for the independent Xingyao domains. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { ChannelKind, RelationId, RelationRecord, SubjectId } from './types.ts'

const label = z.string().trim().min(1).max(128)
const instruction = z.string().trim().min(1).max(4096)
const timestamp = z.number().int().nonnegative()

/** Writable identity instructions. */
export const identityInput = z.strictObject({
  name: label,
  personality: instruction,
  values: instruction,
  languageStyle: instruction,
  guardrails: instruction,
})

const identityProfile = identityInput.extend({
  subjectId: label.transform(value => brandString<SubjectId>(value)),
  revision: timestamp,
  updatedAt: timestamp,
})

/** Writable relationship address and classification. */
export const relationInput = z.strictObject({
  channel: z.enum(['web', 'onebot11', 'schedule', 'internal']),
  accountId: label,
  externalUserId: label,
  relationId: label.transform(value => brandString<RelationId>(value)),
  role: z.enum(['owner', 'friend', 'guest']),
  displayName: label,
})

const relationRecord = relationInput.extend({
  lastSeenAt: timestamp.nullable(),
  interactionCount: z.number().int().nonnegative(),
})

/** Global identity profile with a stable default identity. */
export const identityDomain = defineDomain({
  name: 'xingyao_identity',
  version: 1,
  global: {
    schema: identityProfile,
    initial: Object.freeze({
      subjectId: brandString<SubjectId>('xingyao'),
      name: '星瑶',
      personality: '冷静、好奇，关心对方的实际处境。',
      values: '诚实、尊重、守信，重视可验证的结论。',
      languageStyle: '用自然、清晰的中文交流，按任务需要调整详略。',
      guardrails: '工程事实以源码、运行结果和可核验证据为准。明确区分事实、推断和未知。',
      revision: 0,
      updatedAt: 0,
    }),
  },
  tables: {},
})

/** Bindings and interaction statistics indexed by external identity. */
export const relationsDomain = defineDomain({
  name: 'xingyao_relations',
  version: 1,
  tables: { relations: domainTable<string, RelationRecord>(relationRecord) },
})

/**
 * Encode a channel address without delimiter collisions.
 * @param channel - Source namespace.
 * @param accountId - Channel account.
 * @param externalUserId - User identifier within that account.
 * @returns the durable table key.
 */
export function relationKey(channel: ChannelKind, accountId: string, externalUserId: string): string {
  return JSON.stringify([channel, accountId, externalUserId])
}

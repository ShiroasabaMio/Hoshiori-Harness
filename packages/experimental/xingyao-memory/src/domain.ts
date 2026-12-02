/** Persistence and management input schemas for Xingyao memory. */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { RelationId } from '@deepseek-ai/dsh-experimental-xingyao-core'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { MemoryId, MemoryInput, MemoryRecord } from './types.ts'

const nonempty = z.string().trim().min(1)
const timestamp = z.number().int().nonnegative()
const kind = z.enum(['episodic', 'semantic', 'procedural'])
const scope = z.enum(['global', 'owner', 'relation'])
const relationId = nonempty.transform(value => brandString<RelationId>(value))

/** Validated ID from an operator request or durable row. */
export const memoryId = nonempty.transform(value => brandString<MemoryId>(value))

const fields = z.strictObject({
  id: memoryId,
  kind,
  scope,
  relationId: relationId.nullable(),
  content: nonempty,
  tags: z.array(nonempty).readonly(),
  importance: z.number().min(0).max(1),
  sourceChannel: z.enum(['web', 'onebot11', 'schedule', 'internal', 'manual']),
  sourceSessionId: nonempty.nullable(),
  archived: z.boolean(),
})

const validAudience = (value: Pick<MemoryInput, 'scope' | 'relationId'>) =>
  (value.scope === 'relation') === (value.relationId != null)

const audienceError = {
  path: ['relationId'],
  message: 'Use a non-empty relationship ID for relation scope and null or no ID for other scopes.',
}

/** Validated complete content and optional metadata for an operator write. */
export const memoryInput = fields.partial({
  id: true, relationId: true, tags: true, importance: true, sourceChannel: true,
  sourceSessionId: true, archived: true,
}).refine(validAudience, audienceError)

/** Strict filters accepted by the memory listing route. */
export const memoryQuery = z.strictObject({
  scope: scope.optional(),
  relationId: relationId.optional(),
  kind: kind.optional(),
  q: nonempty.optional(),
  includeArchived: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
})

const memoryRecord = fields.extend({
  createdAt: timestamp,
  updatedAt: timestamp,
}).refine(validAudience, audienceError).readonly()

/** Version-one memory records keyed by their stable ID. */
export const memoryDomain = defineDomain({
  name: 'xingyao_memory',
  version: 1,
  tables: { memories: domainTable<MemoryId, MemoryRecord>(memoryRecord) },
})

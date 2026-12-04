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
}).extend({
  expectedRevision: timestamp.optional(),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u).optional(),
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
  forgotten: z.boolean().optional(),
  expiresAt: timestamp.nullable().optional(),
  revision: timestamp.optional(),
  provenance: z.strictObject({ source: z.enum(['dayweave', 'legacy-obsidian']), sourceId: nonempty,
    metadata: z.partialRecord(z.enum(['occurredOn', 'expiresOn', 'sourceType', 'sourceState', 'sourceRef', 'sourceOperationId', 'linkedDayweaveId']), z.string().max(512)).readonly().optional() }).readonly().optional(),
  topic: nonempty.optional(),
}).refine(validAudience, audienceError).readonly()

/** Version-one memory records keyed by their stable ID. */
export const memoryDomain = defineDomain({
  name: 'xingyao_memory',
  version: 1,
  tables: { memories: domainTable<MemoryId, MemoryRecord>(memoryRecord) },
})

const memorySettingsFields = z.strictObject({
  consolidationEnabled: z.boolean(),
  consolidationProvider: z.string().trim(),
  consolidationModel: z.string().trim(),
  idleConsolidationMinutes: z.number().int().min(0).max(240),
  minTurnsToConsolidate: z.number().int().min(1).max(20),
  obsidianWriteBack: z.boolean(),
  relationEpisodicTtlDays: z.number().int().min(0).max(365),
  compactionMaxThresholdTokens: z.number().int().min(4_000).max(500_000),
  compactionRetainTokens: z.number().int().min(1_000).max(128_000),
  compactionSummaryStyle: z.enum(['companion', 'coding']),
  compactionProvider: z.string().trim(),
  compactionModel: z.string().trim(),
  groupBufferMaxMessages: z.number().int().min(5).max(100),
  groupBufferWindowMinutes: z.number().int().min(5).max(240),
})

/** Persisted user-tunable settings for hippocampus consolidation, compaction, and group buffers. */
export const memorySettingsSchema = memorySettingsFields.refine(
  value => value.compactionRetainTokens < value.compactionMaxThresholdTokens,
  {
    path: ['compactionRetainTokens'],
    message: '保留最近对话的 Token 预算必须小于触发压缩的上限。',
  },
)

export type XingyaoMemorySettings = z.infer<typeof memorySettingsSchema>
export const memorySettingsPatch = memorySettingsFields.partial()
export type XingyaoMemorySettingsPatch = z.infer<typeof memorySettingsPatch>

/** Durable settings store kept separate from memory rows to preserve v1 table compatibility. */
export const memorySettingsDomain = defineDomain({
  name: 'xingyao_memory_settings',
  version: 1,
  tables: {
    settings: domainTable<string, XingyaoMemorySettings>(memorySettingsSchema),
  },
})

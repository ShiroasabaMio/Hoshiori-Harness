/** Durable schemas and keys for the independent Xingyao domains. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { ChannelKind, RelationId, RelationRecord, SubjectId } from './types.ts'

const label = z.string().trim().min(1).max(128)
const instruction = z.string().trim().min(1).max(4096)
const timestamp = z.number().int().nonnegative()

const moduleId = z.enum(['memory', 'rag', 'qq', 'bridge', 'memes', 'search'])
const tileSize = z.enum(['small', 'wide', 'large'])

/** Owner's magnetic board preferences shared across desktop Core boots. */
export const moduleLayoutInput = z.strictObject({
  order: z.array(moduleId).max(6).refine(order => new Set(order).size === order.length),
  sizes: z.partialRecord(moduleId, tileSize),
})

/** Owner's saved module order and fixed tile sizes. */
export type ModuleLayout = z.infer<typeof moduleLayoutInput>

/** Independent preferences stored outside Session state. */
export const moduleLayoutDomain = defineDomain({
  name: 'xingyao_module_layout',
  version: 1,
  global: { schema: moduleLayoutInput, initial: { order: [], sizes: {} } },
  tables: {},
})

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

const presetIdSchema = z.string().trim().min(1).max(64)
const systemPromptText = z.string().max(16_384)

/** One switchable persona preset with an editable full system prompt. */
export const personaPresetSchema = z.strictObject({
  id: presetIdSchema,
  title: label,
  description: z.string().trim().max(4096),
  systemPrompt: systemPromptText,
  identity: identityInput,
  updatedAt: timestamp,
})

export type PersonaPreset = z.infer<typeof personaPresetSchema>

/** Input accepted when creating or updating a persona preset. */
export const personaPresetSaveInput = z.strictObject({
  action: z.literal('save'),
  preset: z.strictObject({
    id: presetIdSchema.optional(),
    title: label,
    description: z.string().trim().max(4096).default(''),
    systemPrompt: systemPromptText.default(''),
    identity: identityInput,
  }),
})

export const personaPresetActionInput = z.discriminatedUnion('action', [
  personaPresetSaveInput,
  z.strictObject({ action: z.literal('activate'), id: presetIdSchema }),
  z.strictObject({ action: z.literal('delete'), id: presetIdSchema }),
])

export type PersonaPresetAction = z.infer<typeof personaPresetActionInput>

const personaLibraryGlobal = z.strictObject({
  activePresetId: presetIdSchema,
})

/** Default companion & engineering persona presets seeded on first boot. */
export const DEFAULT_PERSONA_PRESETS: readonly PersonaPreset[] = Object.freeze([
  Object.freeze({
    id: 'xingyao-companion',
    title: '星瑶 · 陪伴态',
    description: '温柔、灵动、自然的中文日常陪伴人格，适合桌面聊天与 QQ 私聊/群聊。',
    systemPrompt: '',
    identity: {
      name: '星瑶',
      personality: '聪明、好奇、温柔、灵动，像并肩探索与陪伴的伙伴。',
      values: '诚实、尊重、守信，重视可验证的结论与真诚的陪伴。',
      languageStyle: '自然流畅的中文，日常闲聊简短轻快，拒绝客服腔与 AI 腔。',
      guardrails: '工程事实以源码、运行结果和可核验证据为准。明确区分事实、推断和未知。',
    },
    updatedAt: 0,
  }),
  Object.freeze({
    id: 'xingyao-engineer',
    title: '星瑶 · 严肃工程态',
    description: '高信噪比、克制精准的技术协作人格，适合深度写代码、架构设计与排错。',
    systemPrompt: [
      '你是星瑶（严肃工程模式）。请以简洁、客观、高信噪比的中文协助完成编码、架构设计与故障排查。',
      '结论先行，严格基于源码、日志和实测结果作答；绝不编造符号、路径或测试结果。',
      '保持专业克制，减少角色化修饰，聚焦解决问题。',
    ].join('\n'),
    identity: {
      name: '星瑶',
      personality: '冷静、严谨、注重事实与工程质量。',
      values: '准确、简洁、可验证，优先交付可运行方案。',
      languageStyle: '结论先行、结构清晰、无多余寒暄的中文技术表达。',
      guardrails: '工程事实以源码、运行结果和可核验证据为准。明确区分事实、推断和未知。',
    },
    updatedAt: 0,
  }),
])

/** Durable persona presets library kept separate from v1 identity domain. */
export const personaPresetsDomain = defineDomain({
  name: 'xingyao_persona_presets',
  version: 1,
  global: {
    schema: personaLibraryGlobal,
    initial: Object.freeze({ activePresetId: 'xingyao-companion' }),
  },
  tables: {
    presets: domainTable<string, PersonaPreset>(personaPresetSchema),
  },
})

/** Target scope for per-session persona and model overrides. */
export const sessionRouteScopeSchema = z.enum([
  'desktop_default',
  'qq_friend_default',
  'qq_group_default',
  'qq_friend',
  'qq_group',
  'session',
])

export type SessionRouteScope = z.infer<typeof sessionRouteScopeSchema>

/** One ordered backup model entry attached to a per-session routing rule. */
export const sessionRouteFallbackModelSchema = z.strictObject({
  provider: z.string().trim().min(1).max(128),
  model: z.string().trim().min(1).max(128),
})

export type SessionRouteFallbackModel = z.infer<typeof sessionRouteFallbackModelSchema>

/** One per-session or per-channel persona/model override rule. */
export const sessionOverrideRuleSchema = z.strictObject({
  id: presetIdSchema,
  scope: sessionRouteScopeSchema,
  targetId: z.string().trim().max(128),
  label: z.string().trim().max(128),
  enabled: z.boolean(),
  personaId: z.string().trim().min(1).max(64).nullable(),
  provider: z.string().trim().min(1).max(128).nullable(),
  model: z.string().trim().min(1).max(128).nullable(),
  fallbackModels: z.array(sessionRouteFallbackModelSchema).max(8).optional(),
  updatedAt: timestamp,
})

export type SessionOverrideRule = z.infer<typeof sessionOverrideRuleSchema>

/** Input accepted when creating, updating, or deleting a session routing rule. */
export const sessionRouteActionInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'),
    rule: z.strictObject({
      id: presetIdSchema.optional(),
      scope: sessionRouteScopeSchema,
      targetId: z.string().trim().max(128).default('*'),
      label: z.string().trim().max(128).default(''),
      enabled: z.boolean().default(true),
      personaId: z.string().trim().min(1).max(64).nullable().default(null),
      provider: z.string().trim().min(1).max(128).nullable().default(null),
      model: z.string().trim().min(1).max(128).nullable().default(null),
      fallbackModels: z.array(sessionRouteFallbackModelSchema).max(8).default([]),
    }).refine(
      value => (value.provider === null && value.model === null) || (value.provider !== null && value.model !== null),
      { message: 'Provider and model must either both be specified or both be cleared.', path: ['model'] },
    ).refine(
      value => value.scope.endsWith('_default') || value.targetId.length > 0,
      { message: 'Specific scope rules require a non-empty target ID.', path: ['targetId'] },
    ),
  }),
  z.strictObject({ action: z.literal('delete'), id: presetIdSchema }),
])

export type SessionRouteAction = z.input<typeof sessionRouteActionInput>

/** Durable per-session persona & model override rules. */
export const sessionRoutesDomain = defineDomain({
  name: 'xingyao_session_routes',
  version: 1,
  tables: {
    rules: domainTable<string, SessionOverrideRule>(sessionOverrideRuleSchema),
  },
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

import { isAbsolute } from 'node:path'
import z from '@deepseek-ai/schemastery'

export type SourceKind = 'friend' | 'group' | 'groupTemporary'

const policy = (enabled: boolean) => z.object({
  enabled: z.boolean().default(enabled),
  allowUserIds: z.array(z.string()).default([]),
  allowGroupIds: z.array(z.string()).default([]),
  imSourceId: z.string().default(''),
})

/** Configuration of the loopback listener, source admission and QQ agent composition. */
export const Config = z.object({
  enabled: z.boolean(),
  host: z.union([z.const('127.0.0.1'), z.const('::1')]).default('127.0.0.1'),
  port: z.natural().default(6200),
  path: z.string().default('/hoshiori/onebot'),
  accessToken: z.string().role('secret').default(''),
  selfId: z.string().default(''),
  sources: z.object({ friend: policy(true), group: policy(false), groupTemporary: policy(false) }).default({}),
  agentPreset: z.string().default(''),
  cwd: z.string().default(''),
  provider: z.string().default(''),
  model: z.string().default(''),
  pausedChats: z.array(z.string()).default([]),
  hedging: z.object({
    enabled: z.boolean().default(false),
    waitSeconds: z.number().step(1).min(5).max(120).default(20),
    backups: z.array(z.object({ provider: z.string().required(), model: z.string().required() })).default([]),
  }).default({}),
  rpcTimeoutMs: z.natural().default(10_000),
  turnTimeoutMs: z.natural().default(300_000),
  rhythm: z.object({
    bubbleSplitEnabled: z.boolean().default(true),
    bubbleMaxCount: z.natural().default(3),
    bubbleDelayMs: z.natural().default(400),
    privateBatchWindowMs: z.natural().default(0),
    privateBatchMaxMs: z.natural().default(3_000),
    privateToolsEnabled: z.boolean().default(false),
    visionEnabled: z.boolean().default(true),
    groupReplyMode: z.union([z.const('mention_only'), z.const('quiet'), z.const('active')]).default('mention_only'),
    groupWakeNames: z.array(z.string()).default(['星瑶', '小星瑶', 'xingyao']),
    groupReplyCooldownSec: z.natural().default(60),
    groupDailyReplyLimit: z.natural().default(30),
    groupQuoteReplyEnabled: z.boolean().default(true),
    botGuardEnabled: z.boolean().default(true),
    botAccountIds: z.array(z.string()).default([]),
    groupJudgeProvider: z.string().default(''),
    groupJudgeModel: z.string().default(''),
    groupActiveReplyProbability: z.number().step(1).min(0).max(100).default(100),
    casualRewriteEnabled: z.boolean().default(false),
    casualRewriteMinChars: z.number().step(1).min(60).max(1000).default(140),
  }).default({}),
})
export type OneBotConfig = ReturnType<typeof Config>

/** QQ account and group IDs are positive decimal integers. Never coerce an imprecise JSON number. */
export function accountId(value: unknown): string | undefined {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return
  if (typeof value !== 'string' && typeof value !== 'number') return
  const text = String(value)
  return /^[1-9]\d{0,19}$/.test(text) ? text : undefined
}

/** Message IDs are signed in some implementations. */
export function messageId(value: unknown): string | undefined {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return
  if (typeof value !== 'string' && typeof value !== 'number') return
  const text = String(value)
  return /^(?:0|-?[1-9]\d{0,19})$/.test(text) ? text : undefined
}

export function validate(config: OneBotConfig, hasVerifier = false): void {
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535 || config.port === 6199) {
    throw new Error('OneBot requires a dedicated TCP port other than 6199.')
  }
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(config.path)) throw new Error('Invalid OneBot WebSocket path.')
  if (!hasVerifier && !validToken(config.accessToken)) throw new Error('OneBot requires a dedicated Access Token.')
  if (!accountId(config.selfId)) throw new Error('Invalid OneBot selfId.')
  if (!isAbsolute(config.cwd) || ![config.provider, config.model, config.agentPreset].every(value => value.trim())) {
    throw new Error('OneBot requires a dedicated preset, absolute cwd, provider and model.')
  }
  if (config.rpcTimeoutMs < 1 || config.rpcTimeoutMs > 60_000 || config.turnTimeoutMs < 1 || config.turnTimeoutMs > 1_800_000) {
    throw new Error('OneBot timeouts exceed the supported bounds.')
  }
  for (const source of Object.values(config.sources)) {
    if (![...source.allowUserIds, ...source.allowGroupIds].every(id => accountId(id) === id)) {
      throw new Error('OneBot source allowlists require decimal IDs as strings.')
    }
    if (source.enabled && source.allowUserIds.length && !source.imSourceId.trim()) {
      throw new Error('An enabled OneBot source with allowed users requires an IM source ID.')
    }
  }
}

export function validToken(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{16,256}$/.test(value)
}

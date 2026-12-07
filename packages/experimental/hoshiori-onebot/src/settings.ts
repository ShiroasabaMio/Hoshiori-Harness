import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { credentialKey, type CredentialProvider, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { accountId, Config, validToken, type OneBotConfig } from './config.ts'

export interface ChannelRhythmConfig {
  bubbleSplitEnabled: boolean
  bubbleMaxCount: number
  bubbleDelayMs: number
  privateBatchWindowMs: number
  privateBatchMaxMs: number
  privateToolsEnabled?: boolean
  visionEnabled: boolean
  groupReplyMode: 'mention_only' | 'quiet' | 'active'
  groupWakeNames: string[]
  groupReplyCooldownSec: number
  groupDailyReplyLimit: number
  groupQuoteReplyEnabled?: boolean
  botGuardEnabled?: boolean
  botAccountIds?: string[]
  groupJudgeProvider?: string
  groupJudgeModel?: string
  groupActiveReplyProbability?: number
  casualRewriteEnabled?: boolean
  casualRewriteMinChars?: number
}

export interface ChannelConfig {
  connection: { enabled: boolean; host: '127.0.0.1' | '::1'; port: number; websocketPath: string; selfId: string | null }
  accessControl: {
    allowUserIds: string[]
    allowGroupIds?: string[]
    privateMessageEnabled: boolean
    groupMessageEnabled: boolean
    groupTemporaryMessageEnabled: boolean
  }
  agentBinding: { profile: string; preset: string | null; provider: string | null; model: string | null; workingDirectory: string | null }
  rhythm?: ChannelRhythmConfig
  hedging?: OneBotConfig['hedging']
  pausedChats?: string[]
}

export class SettingsError extends Error {
  constructor(readonly code: string, message: string, readonly field: string | null = null, readonly status = 400) {
    super(message)
  }
}

interface Snapshot { revision: number; config: ChannelConfig; verifier: string | null }

export function fields(value: unknown, allowed: readonly string[], at: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new SettingsError('INVALID_INPUT', 'Expected an object containing only supported fields.', at)
  }
  return value as Record<string, unknown>
}

function required<T>(value: unknown, field: string, check: (value: unknown) => value is T): T {
  if (!check(value)) throw new SettingsError('INVALID_INPUT', 'Invalid or missing value.', field)
  return value
}

const bool = (v: unknown): v is boolean => typeof v === 'boolean'
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096 && v.trim() === v && !/[\x00-\x1f\x7f]/.test(v)
const qqId = (v: unknown): v is string => typeof v === 'string' && accountId(v) === v
const loopback = (v: unknown): v is ChannelConfig['connection']['host'] => v === '127.0.0.1' || v === '::1'
const port = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535 && v !== 6199
const wsPath = (v: unknown): v is string => typeof v === 'string' && v.length <= 256 && /^\/[a-zA-Z0-9_/-]+$/.test(v) && !v.includes('//')
const version = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const users = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 512 && v.every(qqId) && new Set(v).size === v.length
const nullableText = (v: unknown): v is string | null => v === null || text(v)
const nullableId = (v: unknown): v is string | null => v === null || qqId(v)

const intRange = (min: number, max: number) => (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const groupMode = (v: unknown): v is ChannelRhythmConfig['groupReplyMode'] =>
  v === 'mention_only' || v === 'quiet' || v === 'active'
const wakeNames = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 32 && v.every(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 64)

function parseRhythm(value: unknown): ChannelRhythmConfig {
  const r = fields(value, [
    'bubbleSplitEnabled', 'bubbleMaxCount', 'bubbleDelayMs',
    'privateBatchWindowMs', 'privateBatchMaxMs', 'privateToolsEnabled', 'visionEnabled',
    'groupReplyMode', 'groupWakeNames', 'groupReplyCooldownSec', 'groupDailyReplyLimit',
    'groupQuoteReplyEnabled', 'botGuardEnabled', 'botAccountIds', 'groupJudgeProvider', 'groupJudgeModel',
    'groupActiveReplyProbability', 'casualRewriteEnabled', 'casualRewriteMinChars',
  ], 'rhythm')
  const optStr = (v: unknown): v is string => typeof v === 'string' && v.length <= 128
  return {
    bubbleSplitEnabled: required(r.bubbleSplitEnabled, 'rhythm.bubbleSplitEnabled', bool),
    bubbleMaxCount: required(r.bubbleMaxCount, 'rhythm.bubbleMaxCount', intRange(1, 3)),
    bubbleDelayMs: required(r.bubbleDelayMs, 'rhythm.bubbleDelayMs', intRange(0, 5_000)),
    privateBatchWindowMs: required(r.privateBatchWindowMs, 'rhythm.privateBatchWindowMs', intRange(0, 10_000)),
    privateBatchMaxMs: required(r.privateBatchMaxMs, 'rhythm.privateBatchMaxMs', intRange(0, 30_000)),
    ...(r.privateToolsEnabled === undefined ? {} : {
      privateToolsEnabled: required(r.privateToolsEnabled, 'rhythm.privateToolsEnabled', bool),
    }),
    visionEnabled: required(r.visionEnabled, 'rhythm.visionEnabled', bool),
    groupReplyMode: required(r.groupReplyMode, 'rhythm.groupReplyMode', groupMode),
    groupWakeNames: [...new Set(required(r.groupWakeNames, 'rhythm.groupWakeNames', wakeNames).map(s => s.trim()))],
    groupReplyCooldownSec: required(r.groupReplyCooldownSec, 'rhythm.groupReplyCooldownSec', intRange(0, 3_600)),
    groupDailyReplyLimit: required(r.groupDailyReplyLimit, 'rhythm.groupDailyReplyLimit', intRange(0, 500)),
    ...(r.groupQuoteReplyEnabled === undefined ? {} : {
      groupQuoteReplyEnabled: required(r.groupQuoteReplyEnabled, 'rhythm.groupQuoteReplyEnabled', bool),
    }),
    ...(r.botGuardEnabled === undefined ? {} : {
      botGuardEnabled: required(r.botGuardEnabled, 'rhythm.botGuardEnabled', bool),
    }),
    ...(r.botAccountIds === undefined ? {} : {
      botAccountIds: [...required(r.botAccountIds, 'rhythm.botAccountIds', users)].sort(),
    }),
    ...(r.groupJudgeProvider === undefined ? {} : {
      groupJudgeProvider: required(r.groupJudgeProvider, 'rhythm.groupJudgeProvider', optStr).trim(),
    }),
    ...(r.groupJudgeModel === undefined ? {} : {
      groupJudgeModel: required(r.groupJudgeModel, 'rhythm.groupJudgeModel', optStr).trim(),
    }),
    ...(r.groupActiveReplyProbability === undefined ? {} : {
      groupActiveReplyProbability: required(
        r.groupActiveReplyProbability,
        'rhythm.groupActiveReplyProbability',
        intRange(0, 100),
      ),
    }),
    ...(r.casualRewriteEnabled === undefined ? {} : {
      casualRewriteEnabled: required(r.casualRewriteEnabled, 'rhythm.casualRewriteEnabled', bool),
    }),
    ...(r.casualRewriteMinChars === undefined ? {} : {
      casualRewriteMinChars: required(r.casualRewriteMinChars, 'rhythm.casualRewriteMinChars', intRange(60, 1000)),
    }),
  }
}

export function parseConfig(value: unknown): ChannelConfig {
  const root = fields(value, ['connection', 'accessControl', 'agentBinding', 'rhythm', 'hedging', 'pausedChats'], 'config')
  const c = fields(root.connection, ['enabled', 'host', 'port', 'websocketPath', 'selfId'], 'connection')
  const a = fields(root.accessControl, [
    'allowUserIds', 'allowGroupIds', 'privateMessageEnabled', 'groupMessageEnabled', 'groupTemporaryMessageEnabled',
  ], 'accessControl')
  const b = fields(root.agentBinding, ['profile', 'preset', 'provider', 'model', 'workingDirectory'], 'agentBinding')
  return {
    connection: {
      enabled: required(c.enabled, 'connection.enabled', bool), host: required(c.host, 'connection.host', loopback),
      port: required(c.port, 'connection.port', port), websocketPath: required(c.websocketPath, 'connection.websocketPath', wsPath),
      selfId: required(c.selfId, 'connection.selfId', nullableId),
    },
    accessControl: {
      allowUserIds: [...required(a.allowUserIds, 'accessControl.allowUserIds', users)].sort(),
      ...(a.allowGroupIds === undefined ? {} : {
        allowGroupIds: [...required(a.allowGroupIds, 'accessControl.allowGroupIds', users)].sort(),
      }),
      privateMessageEnabled: required(a.privateMessageEnabled, 'accessControl.privateMessageEnabled', bool),
      groupMessageEnabled: required(a.groupMessageEnabled, 'accessControl.groupMessageEnabled', bool),
      groupTemporaryMessageEnabled: required(a.groupTemporaryMessageEnabled, 'accessControl.groupTemporaryMessageEnabled', bool),
    },
    agentBinding: {
      profile: required(b.profile, 'agentBinding.profile', text), preset: required(b.preset, 'agentBinding.preset', nullableText),
      provider: required(b.provider, 'agentBinding.provider', nullableText), model: required(b.model, 'agentBinding.model', nullableText),
      workingDirectory: required(b.workingDirectory, 'agentBinding.workingDirectory', nullableText),
    },
    ...(root.rhythm === undefined ? {} : { rhythm: parseRhythm(root.rhythm) }),
    ...(root.hedging === undefined ? {} : { hedging: parseHedging(root.hedging) }),
    ...(root.pausedChats === undefined ? {} : { pausedChats: parsePausedChats(root.pausedChats) }),
  }
}

/** Validate the complete list of QQ chats with automatic replies paused. */
function parsePausedChats(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 512
    || !input.every(item => typeof item === 'string' && /^(?:friend|group):[1-9][0-9]{0,19}$/u.test(item))) {
    throw new SettingsError('INVALID_INPUT', 'Expected up to 512 QQ chat identifiers.', 'pausedChats')
  }
  return [...new Set<string>(input)].sort()
}

function parseHedging(value: unknown): OneBotConfig['hedging'] {
  const input = fields(value, ['enabled', 'waitSeconds', 'backups'], 'hedging')
  if (!Array.isArray(input.backups) || input.backups.length > 12) {
    throw new SettingsError('INVALID_INPUT', 'Supply up to twelve backup model routes.', 'hedging.backups')
  }
  const backups = input.backups.map((row, index) => {
    const route = fields(row, ['provider', 'model'], `hedging.backups.${index}`)
    return {
      provider: required(route.provider, `hedging.backups.${index}.provider`, text),
      model: required(route.model, `hedging.backups.${index}.model`, text),
    }
  })
  if (new Set(backups.map(({ provider, model }) => JSON.stringify([provider, model]))).size !== backups.length) {
    throw new SettingsError('INVALID_INPUT', 'Backup routes must be unique.', 'hedging.backups')
  }
  return {
    enabled: required(input.enabled, 'hedging.enabled', bool),
    waitSeconds: required(input.waitSeconds, 'hedging.waitSeconds', intRange(5, 120)),
    backups,
  }
}

export async function checkWorkingDirectory(value: unknown): Promise<void> {
  // Windows UNC and device namespaces may contact an external service during stat().
  if (!text(value) || !isAbsolute(value) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value))
    || !await stat(value).then(info => info.isDirectory(), () => false)) {
    throw new SettingsError('INVALID_WORKING_DIRECTORY', 'Select an existing absolute directory on this host.', 'agentBinding.workingDirectory')
  }
}

export function parseRevision(value: unknown): number { return required(value, 'expectedRevision', version) }
export function parseUserId(value: unknown): string { return required(value, 'userId', qqId) }
export const tokenVerifier = (token: string): string => createHash('sha256').update(`Bearer ${token}`).digest('hex')

function parseRecord(record: CredentialRecord | undefined, fallback: Snapshot): Snapshot {
  if (record === undefined) return fallback
  try {
    if (record.kind !== 'grant') throw new Error()
    const value = fields(record.payload, ['format', 'revision', 'config', 'verifier'], 'storage')
    if (value.format !== 1 || !version(value.revision) || value.revision === 0 ||
      !(value.verifier === null || typeof value.verifier === 'string' && /^[a-f0-9]{64}$/.test(value.verifier))) throw new Error()
    return { revision: value.revision, config: parseConfig(value.config), verifier: value.verifier }
  } catch {
    throw new SettingsError('STORAGE_INVALID', 'The stored channel settings are invalid or use an unsupported format.', null, 500)
  }
}

export class ChannelSettings {
  private readonly key
  private readonly fallback: Snapshot
  private readonly legacyVerifier: string | null

  constructor(private readonly store: CredentialProvider, readonly profile: string, profileDirectory: string,
    private readonly bootstrap: OneBotConfig) {
    this.key = credentialKey('hoshiori-onebot', `profile-${createHash('sha256').update(profileDirectory).digest('hex')}`)
    const candidate = bootstrap.accessToken || process.env.HOSHIORI_ONEBOT_TOKEN
    this.legacyVerifier = validToken(candidate) ? tokenVerifier(candidate) : null
    this.fallback = { revision: 0, verifier: null, config: {
      connection: { enabled: bootstrap.enabled ?? Boolean(bootstrap.selfId && this.legacyVerifier), host: bootstrap.host,
        port: bootstrap.port, websocketPath: bootstrap.path, selfId: bootstrap.selfId || null },
      accessControl: {
        allowUserIds: [...new Set(bootstrap.sources.friend.allowUserIds)].sort(),
        privateMessageEnabled: bootstrap.sources.friend.enabled,
        groupMessageEnabled: bootstrap.sources.group.enabled,
        groupTemporaryMessageEnabled: bootstrap.sources.groupTemporary.enabled,
      },
      agentBinding: { profile, preset: bootstrap.agentPreset || null, provider: bootstrap.provider || null,
        model: bootstrap.model || null, workingDirectory: bootstrap.cwd || null },
    } }
  }

  async read(): Promise<Snapshot> { return parseRecord(await this.store.readRecord(this.key), this.fallback) }

  verifier(snapshot: Snapshot): string | null { return snapshot.verifier ?? this.legacyVerifier }

  publicView(snapshot: Snapshot) {
    return { config: snapshot.config, revision: snapshot.revision,
      authentication: { mode: 'bearer', selfIdHeader: 'X-Self-ID', clientRole: 'Universal',
        token: { configured: this.verifier(snapshot) !== null,
          source: snapshot.verifier !== null ? 'managed' : this.legacyVerifier !== null ? 'legacy' : 'unset' } },
      supportedSources: { privateMessage: true, groupMessage: true, groupTemporaryMessage: false },
    }
  }

  runtimeConfig(snapshot: Snapshot): OneBotConfig {
    const { connection, accessControl, agentBinding, rhythm, hedging, pausedChats } = snapshot.config
    const baseRhythm = this.bootstrap.rhythm
    const effectiveRhythm = rhythm ?? {
      ...baseRhythm,
      privateBatchWindowMs: baseRhythm.privateBatchWindowMs > 0 ? baseRhythm.privateBatchWindowMs : 1_200,
    }
    return Config({ ...this.bootstrap, enabled: connection.enabled, host: connection.host, port: connection.port,
      path: connection.websocketPath, selfId: connection.selfId ?? '', accessToken: '', agentPreset: agentBinding.preset ?? '',
      provider: agentBinding.provider ?? '', model: agentBinding.model ?? '', cwd: agentBinding.workingDirectory ?? '',
      sources: {
        friend: { ...this.bootstrap.sources.friend, enabled: accessControl.privateMessageEnabled, allowUserIds: accessControl.allowUserIds,
          imSourceId: this.bootstrap.sources.friend.imSourceId || 'hoshiori-onebot-friends' },
        group: {
          ...this.bootstrap.sources.group,
          enabled: accessControl.groupMessageEnabled,
          allowUserIds: accessControl.allowUserIds,
          allowGroupIds: accessControl.allowGroupIds ?? this.bootstrap.sources.group.allowGroupIds,
          imSourceId: this.bootstrap.sources.group.imSourceId || 'hoshiori-onebot-groups',
        },
        groupTemporary: { ...this.bootstrap.sources.groupTemporary, enabled: accessControl.groupTemporaryMessageEnabled },
      },
      rhythm: effectiveRhythm,
      hedging: hedging ?? this.bootstrap.hedging,
      pausedChats: pausedChats ?? this.bootstrap.pausedChats,
    })
  }

  proposed(current: Snapshot, config: ChannelConfig, token: unknown): Snapshot {
    const verifier = token === undefined ? current.verifier : tokenVerifier(required(token, 'token', validToken))
    return { revision: current.revision, config, verifier }
  }

  async update(expected: number, edit: (current: Snapshot) => Promise<Snapshot>): Promise<Snapshot> {
    const record = await this.store.modifyRecord(this.key, async (stored) => {
      const current = parseRecord(stored, this.fallback)
      if (expected !== current.revision) {
        throw new SettingsError('REVISION_CONFLICT', 'Reload the current configuration before retrying.', 'expectedRevision', 409)
      }
      const next = await edit(current)
      if (
        stored !== undefined
        && JSON.stringify(next.config) === JSON.stringify(current.config)
        && next.verifier === current.verifier
      ) return undefined
      return { kind: 'grant', payload: { format: 1, revision: current.revision + 1, config: next.config, verifier: next.verifier } }
    })
    return parseRecord(record, this.fallback)
  }
}

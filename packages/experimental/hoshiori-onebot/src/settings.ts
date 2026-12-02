import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { credentialKey, type CredentialProvider, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { accountId, Config, validToken, type OneBotConfig } from './config.ts'

export interface ChannelConfig {
  connection: { enabled: boolean; host: '127.0.0.1' | '::1'; port: number; websocketPath: string; selfId: string | null }
  accessControl: {
    allowUserIds: string[]; privateMessageEnabled: boolean; groupMessageEnabled: boolean; groupTemporaryMessageEnabled: boolean
  }
  agentBinding: { profile: string; preset: string | null; provider: string | null; model: string | null; workingDirectory: string | null }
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

export function parseConfig(value: unknown): ChannelConfig {
  const root = fields(value, ['connection', 'accessControl', 'agentBinding'], 'config')
  const c = fields(root.connection, ['enabled', 'host', 'port', 'websocketPath', 'selfId'], 'connection')
  const a = fields(root.accessControl, ['allowUserIds', 'privateMessageEnabled', 'groupMessageEnabled', 'groupTemporaryMessageEnabled'], 'accessControl')
  const b = fields(root.agentBinding, ['profile', 'preset', 'provider', 'model', 'workingDirectory'], 'agentBinding')
  return {
    connection: {
      enabled: required(c.enabled, 'connection.enabled', bool), host: required(c.host, 'connection.host', loopback),
      port: required(c.port, 'connection.port', port), websocketPath: required(c.websocketPath, 'connection.websocketPath', wsPath),
      selfId: required(c.selfId, 'connection.selfId', nullableId),
    },
    accessControl: {
      allowUserIds: [...required(a.allowUserIds, 'accessControl.allowUserIds', users)].sort(),
      privateMessageEnabled: required(a.privateMessageEnabled, 'accessControl.privateMessageEnabled', bool),
      groupMessageEnabled: required(a.groupMessageEnabled, 'accessControl.groupMessageEnabled', bool),
      groupTemporaryMessageEnabled: required(a.groupTemporaryMessageEnabled, 'accessControl.groupTemporaryMessageEnabled', bool),
    },
    agentBinding: {
      profile: required(b.profile, 'agentBinding.profile', text), preset: required(b.preset, 'agentBinding.preset', nullableText),
      provider: required(b.provider, 'agentBinding.provider', nullableText), model: required(b.model, 'agentBinding.model', nullableText),
      workingDirectory: required(b.workingDirectory, 'agentBinding.workingDirectory', nullableText),
    },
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
      accessControl: { allowUserIds: [...new Set(bootstrap.sources.friend.allowUserIds)].sort(), privateMessageEnabled: bootstrap.sources.friend.enabled,
        groupMessageEnabled: bootstrap.sources.group.enabled, groupTemporaryMessageEnabled: bootstrap.sources.groupTemporary.enabled },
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
      supportedSources: { privateMessage: true, groupMessage: false, groupTemporaryMessage: false },
    }
  }

  runtimeConfig(snapshot: Snapshot): OneBotConfig {
    const { connection, accessControl, agentBinding } = snapshot.config
    return Config({ ...this.bootstrap, enabled: connection.enabled, host: connection.host, port: connection.port,
      path: connection.websocketPath, selfId: connection.selfId ?? '', accessToken: '', agentPreset: agentBinding.preset ?? '',
      provider: agentBinding.provider ?? '', model: agentBinding.model ?? '', cwd: agentBinding.workingDirectory ?? '',
      sources: {
        friend: { ...this.bootstrap.sources.friend, enabled: accessControl.privateMessageEnabled, allowUserIds: accessControl.allowUserIds,
          imSourceId: this.bootstrap.sources.friend.imSourceId || 'hoshiori-onebot-friends' },
        group: { ...this.bootstrap.sources.group, enabled: accessControl.groupMessageEnabled },
        groupTemporary: { ...this.bootstrap.sources.groupTemporary, enabled: accessControl.groupTemporaryMessageEnabled },
      },
    })
  }

  proposed(current: Snapshot, config: ChannelConfig, token: unknown): Snapshot {
    const verifier = token === undefined ? current.verifier : tokenVerifier(required(token, 'token', validToken))
    return { revision: current.revision, config, verifier }
  }

  async update(expected: number, edit: (current: Snapshot) => Promise<Snapshot>): Promise<Snapshot> {
    const record = await this.store.modifyRecord(this.key, async stored => {
      const current = parseRecord(stored, this.fallback)
      if (expected !== current.revision) {
        throw new SettingsError('REVISION_CONFLICT', 'Reload the current configuration before retrying.', 'expectedRevision', 409)
      }
      const next = await edit(current)
      if (stored !== undefined && JSON.stringify(next.config) === JSON.stringify(current.config) && next.verifier === current.verifier) return undefined
      return { kind: 'grant', payload: { format: 1, revision: current.revision + 1, config: next.config, verifier: next.verifier } }
    })
    return parseRecord(record, this.fallback)
  }
}

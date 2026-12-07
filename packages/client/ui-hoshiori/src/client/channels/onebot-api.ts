/**
 * Client for Hoshiori OneBot 11 Settings API (`/api/hoshiori/onebot/*`).
 * Strictly follows `packages/experimental/hoshiori-onebot/SETTINGS_API.md`.
 * Uses same-origin owner session cookies; never persists or logs access tokens.
 */
import { formatFriendlyErrorZh } from '../error-i18n.ts'

export type OneBotHost = '127.0.0.1' | '::1'

export interface OneBotConnectionConfig {
  enabled: boolean
  host: OneBotHost
  port: number
  websocketPath: string
  selfId: string | null
}

export type OneBotGroupReplyMode = 'mention_only' | 'quiet' | 'active'

export interface OneBotRhythmConfig {
  bubbleSplitEnabled: boolean
  bubbleMaxCount: number
  bubbleDelayMs: number
  privateBatchWindowMs: number
  privateBatchMaxMs: number
  privateToolsEnabled?: boolean
  visionEnabled: boolean
  groupReplyMode: OneBotGroupReplyMode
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

export const DEFAULT_ONEBOT_RHYTHM: OneBotRhythmConfig = {
  bubbleSplitEnabled: true,
  bubbleMaxCount: 3,
  bubbleDelayMs: 400,
  privateBatchWindowMs: 1200,
  privateBatchMaxMs: 3000,
  privateToolsEnabled: false,
  visionEnabled: true,
  groupReplyMode: 'mention_only',
  groupWakeNames: ['星瑶', '小星瑶', 'xingyao'],
  groupReplyCooldownSec: 60,
  groupDailyReplyLimit: 30,
  groupQuoteReplyEnabled: true,
  botGuardEnabled: true,
  botAccountIds: [],
  groupJudgeProvider: '',
  groupJudgeModel: '',
  groupActiveReplyProbability: 100,
  casualRewriteEnabled: false,
  casualRewriteMinChars: 140,
}

export interface OneBotAccessControlConfig {
  allowUserIds: string[]
  allowGroupIds?: string[]
  privateMessageEnabled: boolean
  groupMessageEnabled: boolean
  groupTemporaryMessageEnabled: boolean
}

export interface OneBotAgentBindingConfig {
  profile: string
  preset: string | null
  provider: string | null
  model: string | null
  workingDirectory: string | null
}

export interface OneBotConfig {
  hedging?: OneBotHedging
  pausedChats?: string[]
  connection: OneBotConnectionConfig
  accessControl: OneBotAccessControlConfig
  agentBinding: OneBotAgentBindingConfig
  rhythm?: OneBotRhythmConfig
}

/** Local transport race for the current QQ channel. */
export interface OneBotHedging {
  enabled: boolean
  waitSeconds: number
  backups: Array<{ provider: string; model: string }>
}

/** Defaults for profiles saved before the optional hedge configuration existed. */
export const DEFAULT_ONEBOT_HEDGING: OneBotHedging = { enabled: false, waitSeconds: 20, backups: [] }

export type TokenSource = 'unset' | 'legacy' | 'managed'

export interface OneBotAuthInfo {
  mode: string
  selfIdHeader: string
  clientRole: string
  token: {
    configured: boolean
    source: TokenSource
  }
}

export interface SupportedSources {
  privateMessage: boolean
  groupMessage: boolean
  groupTemporaryMessage: boolean
}

export type RuntimeState = 'disabled' | 'listening' | 'connected' | 'error'

export interface RuntimeRecentError {
  code: string
  message: string
  at: string
}

export interface RuntimeStatus {
  state: RuntimeState
  enabled: boolean
  listening: boolean
  connected: boolean
  selfId: string | null
  lastMessageAt: string | null
  recentError: RuntimeRecentError | null
  savedRevision: number | null
  appliedRevision: number | null
  appliedConfig: OneBotConfig | null
  restartRequired: boolean
}

export interface ConfigView {
  config: OneBotConfig
  revision: number
  authentication: OneBotAuthInfo
  supportedSources: SupportedSources
  runtime: RuntimeStatus
}

export interface FriendsView {
  revision: number
  allowUserIds: string[]
  runtime: RuntimeStatus
}

export interface ProfileOption {
  id: string
  active: boolean
  editable: boolean
}

export interface ProfilesView {
  profiles: ProfileOption[]
}

export interface PresetOption {
  id: string
  name: string
  available: boolean
}

export interface PresetsView {
  profile: string
  presets: PresetOption[]
}

export interface ProviderOption {
  id: string
  name: string
}

export interface ModelOption {
  provider: string
  id: string
  name: string
  acceptsText: boolean
}

export interface ModelsView {
  profile: string
  providers: ProviderOption[]
  provider: string | null
  models: ModelOption[]
}

export interface SnowLumaWsClientEntry {
  name: string
  enabled: boolean
  url: string
  role: string
  accessToken: string
  messageFormat: string
  reportSelfMessage: boolean
  reconnectIntervalMs: number
}

export interface SnowLumaSnippet {
  revision: number
  tokenPlaceholder: string
  networks: {
    wsClients: SnowLumaWsClientEntry[]
  }
}

export interface OneBotApiError {
  status: number
  code: string
  message: string
  field: string | null
}

export type OneBotApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: OneBotApiError }

export interface SaveConfigPayload {
  expectedRevision: number
  config: OneBotConfig
  token?: string
}

export interface MutateFriendPayload {
  expectedRevision: number
  operation: 'add' | 'remove'
  userId: string
}

export interface ValidateConfigPayload {
  config: OneBotConfig
  token?: string
}

/** One non-content row of the owner's recent QQ activity. */
export interface OneBotActivityRow {
  key: string
  chat: string
  at: number
  state: 'received' | 'merged' | 'ignored' | 'generating' | 'no-reply' | 'confirmed' | 'failed' | 'uncertain' | 'partial'
  reason?: string
  route?: string
  sessionId?: string
}

/** Persisted owner reminder and its current delivery state. */
export interface OneBotReminder {
  id: string
  chat: string
  due: number
  text: string
  state: 'pending' | 'cancelled' | 'confirmed' | 'failed' | 'uncertain' | 'partial'
}

/** Current reply pauses and revision for optimistic settings updates. */
export interface OneBotChatPauses {
  revision: number
  pausedChats: string[]
}

export interface OneBotApiClient {
  getActivity?(): Promise<OneBotApiResult<OneBotActivityRow[]>>
  getChatPauses?(): Promise<OneBotApiResult<OneBotChatPauses>>
  setChatPaused?(chat: string, paused: boolean, expectedRevision: number): Promise<OneBotApiResult<OneBotChatPauses>>
  listReminders?(): Promise<OneBotApiResult<OneBotReminder[]>>
  createReminder?(chat: string, due: number, text: string): Promise<OneBotApiResult<OneBotReminder>>
  cancelReminder?(id: string): Promise<OneBotApiResult<OneBotReminder>>
  getConfig(): Promise<OneBotApiResult<ConfigView>>
  saveConfig(payload: SaveConfigPayload): Promise<OneBotApiResult<ConfigView>>
  getStatus(): Promise<OneBotApiResult<RuntimeStatus>>
  toggleEnabled?: (enabled: boolean) => Promise<OneBotApiResult<ConfigView>>
  getFriends(): Promise<OneBotApiResult<FriendsView>>
  mutateFriend(payload: MutateFriendPayload): Promise<OneBotApiResult<FriendsView>>
  getProfiles(): Promise<OneBotApiResult<ProfilesView>>
  getPresets(): Promise<OneBotApiResult<PresetsView>>
  getModels(provider?: string): Promise<OneBotApiResult<ModelsView>>
  validateWorkingDirectory(workingDirectory: string): Promise<OneBotApiResult<{ valid: true }>>
  validateConfig(payload: ValidateConfigPayload): Promise<OneBotApiResult<{ valid: true }>>
  getSnowLuma(): Promise<OneBotApiResult<SnowLumaSnippet>>
}

const BASE_PATH = '/api/hoshiori/onebot'

const QQ_ID_PATTERN = /^[1-9][0-9]{0,19}$/
const WS_PATH_PATTERN = /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/
const TOKEN_PATTERN = /^[\x21-\x7E]{16,256}$/

/** Validate a QQ numeric ID string (positive decimal, no leading zero, max 20 digits). */
export function isValidQqId(value: string): boolean {
  return QQ_ID_PATTERN.test(value)
}

/** Validate a OneBot WebSocket path string. */
export function isValidWebsocketPath(value: string): boolean {
  return value.length > 0 && value.length <= 256 && WS_PATH_PATTERN.test(value)
}

/** Validate a candidate Access Token format (16-256 printable non-space ASCII chars). */
export function isValidAccessToken(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

export interface LocalValidationIssue {
  field: string
  message: string
}

/**
 * Client-side pre-save validation aligned with `SETTINGS_API.md`.
 * Never echoes raw token content in error messages.
 */
export function validateOneBotDraft(
  config: OneBotConfig,
  tokenInput: string,
  tokenConfigured: boolean,
): LocalValidationIssue[] {
  const issues: LocalValidationIssue[] = []
  const { connection, agentBinding, hedging } = config

  if (hedging !== undefined) {
    if (!Number.isInteger(hedging.waitSeconds) || hedging.waitSeconds < 5 || hedging.waitSeconds > 120) {
      issues.push({ field: 'hedging.waitSeconds', message: '对冲等待时间须为 5–120 秒之间的整数。' })
    }
    if (hedging.backups.some(route => !route.provider || !route.model)) {
      issues.push({ field: 'hedging.backups', message: '请选择每条备用线路的服务商和模型，或删除未完成的线路。' })
    }
  }

  if (connection.host !== '127.0.0.1' && connection.host !== '::1') {
    issues.push({ field: 'connection.host', message: '监听地址仅支持 127.0.0.1 或 ::1。' })
  }

  if (!Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535) {
    issues.push({ field: 'connection.port', message: '监听端口必须为 1–65535 之间的整数。' })
  } else if (connection.port === 6199) {
    issues.push({ field: 'connection.port', message: '端口 6199 为保留端口，请使用其他端口（默认 6200）。' })
  }

  if (!isValidWebsocketPath(connection.websocketPath)) {
    issues.push({
      field: 'connection.websocketPath',
      message: 'WebSocket 路径须以 / 开头，仅含 ASCII 字母、数字、下划线、连字符和单个 /（最长 256 字符）。',
    })
  }

  if (connection.selfId !== null && !isValidQqId(connection.selfId)) {
    issues.push({ field: 'connection.selfId', message: 'QQ 账号须为无前导零的正整数（最多 20 位）。' })
  }

  if (tokenInput.length > 0 && !isValidAccessToken(tokenInput)) {
    issues.push({
      field: 'token',
      message: 'Access Token 须为 16–256 位不含空格的可打印 ASCII 字符。',
    })
  }

  if (connection.enabled) {
    if (connection.selfId === null || connection.selfId.length === 0) {
      issues.push({ field: 'connection.selfId', message: '启用 OneBot 渠道前必须填写机器人 QQ 账号（Self-ID）。' })
    }
    if (!tokenConfigured && tokenInput.length === 0) {
      issues.push({ field: 'token', message: '首次启用 OneBot 渠道时必须设置 Access Token。' })
    }
    if (!agentBinding.preset) {
      issues.push({ field: 'agentBinding.preset', message: '启用前必须选择可用的 Agent Preset。' })
    }
    if (!agentBinding.provider) {
      issues.push({ field: 'agentBinding.provider', message: '启用前必须选择模型 Provider。' })
    }
    if (!agentBinding.model) {
      issues.push({ field: 'agentBinding.model', message: '启用前必须选择支持文本输入的模型。' })
    }
    if (!agentBinding.workingDirectory || agentBinding.workingDirectory.trim().length === 0) {
      issues.push({ field: 'agentBinding.workingDirectory', message: '启用前必须配置宿主上的绝对工作目录。' })
    }
  }

  return issues
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  path: string,
  init?: RequestInit,
): Promise<OneBotApiResult<T>> {
  let response: Response
  try {
    response = await fetchImpl(`${BASE_PATH}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    })
  } catch (err) {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'NETWORK_ERROR',
        message: formatFriendlyErrorZh(err instanceof Error ? err.message : undefined, '无法连接到 Hoshiori 宿主服务。'),
        field: null,
      },
    }
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/json')) {
    const code = response.status === 404
      ? 'ROUTE_NOT_MOUNTED'
      : response.status === 401 || response.status === 403
        ? 'UNAUTHORIZED'
        : response.status === 413
          ? 'BODY_TOO_LARGE'
          : 'NON_JSON_RESPONSE'
    const fallbackMessage = response.status === 404
      ? '当前 Profile 未挂载 OneBot 11 设置路由。'
      : response.status === 401 || response.status === 403
        ? '当前会话未通过宿主认证，请重新登录后重试。'
        : `请求失败（HTTP ${response.status}）。`
    return {
      ok: false,
      error: { status: response.status, code, message: fallbackMessage, field: null },
    }
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return {
      ok: false,
      error: {
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: '后端返回了无法解析的 JSON 响应。',
        field: null,
      },
    }
  }

  if (typeof body === 'object' && body !== null && 'ok' in body) {
    const envelope = body as
      | { ok: true; data: T }
      | { ok: false; error?: { code?: string; message?: string; field?: string | null } }
    if (envelope.ok === true) {
      return { ok: true, data: envelope.data }
    }
    return {
      ok: false,
      error: {
        status: response.status,
        code: envelope.error?.code ?? 'UNKNOWN_ERROR',
        message: envelope.error?.message ?? `请求失败（HTTP ${response.status}）。`,
        field: envelope.error?.field ?? null,
      },
    }
  }

  return {
    ok: false,
    error: {
      status: response.status,
      code: 'UNEXPECTED_ENVELOPE',
      message: `接口返回格式异常（HTTP ${response.status}）。`,
      field: null,
    },
  }
}

/** Create the default browser HTTP client for OneBot 11 Settings API. */
export function createOneBotApiClient(fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): OneBotApiClient {
  return {
    getActivity: () => requestJson<OneBotActivityRow[]>(fetchImpl, '/activity', { method: 'GET' }),
    getChatPauses: () => requestJson<OneBotChatPauses>(fetchImpl, '/chat-pause', { method: 'GET' }),
    setChatPaused: (chat, paused, expectedRevision) => requestJson<OneBotChatPauses>(fetchImpl, '/chat-pause', {
      method: 'POST', body: JSON.stringify({ chat, paused, expectedRevision }),
    }),
    listReminders: () => requestJson<OneBotReminder[]>(fetchImpl, '/reminders', { method: 'GET' }),
    createReminder: (chat, due, text) => requestJson<OneBotReminder>(fetchImpl, '/reminders', {
      method: 'POST', body: JSON.stringify({ action: 'create', chat, due, text }),
    }),
    cancelReminder: id => requestJson<OneBotReminder>(fetchImpl, '/reminders', {
      method: 'POST', body: JSON.stringify({ action: 'cancel', id }),
    }),
    getConfig: () => requestJson<ConfigView>(fetchImpl, '/config', { method: 'GET' }),
    saveConfig: (payload) => {
      const body: SaveConfigPayload = {
        expectedRevision: payload.expectedRevision,
        config: payload.config,
        ...(payload.token !== undefined && payload.token.length > 0 ? { token: payload.token } : {}),
      }
      return requestJson<ConfigView>(fetchImpl, '/config', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    },
    getStatus: () => requestJson<RuntimeStatus>(fetchImpl, '/status', { method: 'GET' }),
    toggleEnabled: enabled => requestJson<ConfigView>(fetchImpl, '/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
    getFriends: () => requestJson<FriendsView>(fetchImpl, '/friends', { method: 'GET' }),
    mutateFriend: payload => requestJson<FriendsView>(fetchImpl, '/friends', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
    getProfiles: () => requestJson<ProfilesView>(fetchImpl, '/profiles', { method: 'GET' }),
    getPresets: () => requestJson<PresetsView>(fetchImpl, '/presets', { method: 'GET' }),
    getModels: (provider) => {
      const query = provider !== undefined && provider.length > 0
        ? `?provider=${encodeURIComponent(provider)}`
        : ''
      return requestJson<ModelsView>(fetchImpl, `/models${query}`, { method: 'GET' })
    },
    validateWorkingDirectory: workingDirectory => requestJson<{ valid: true }>(fetchImpl, '/working-directory', {
      method: 'POST',
      body: JSON.stringify({ workingDirectory }),
    }),
    validateConfig: (payload) => {
      const body: ValidateConfigPayload = {
        config: payload.config,
        ...(payload.token !== undefined && payload.token.length > 0 ? { token: payload.token } : {}),
      }
      return requestJson<{ valid: true }>(fetchImpl, '/validate', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    },
    getSnowLuma: () => requestJson<SnowLumaSnippet>(fetchImpl, '/snowluma', { method: 'GET' }),
  }
}

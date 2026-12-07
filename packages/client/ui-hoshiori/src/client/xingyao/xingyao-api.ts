/**
 * Client for Hoshiori Xingyao Core & Xingyao Memory Host HTTP APIs.
 * Strictly follows `packages/experimental/xingyao-core/src/api.ts`
 * and `packages/experimental/xingyao-memory/src/api.ts`.
 */
import { formatFriendlyErrorZh } from '../error-i18n.ts'

export type XingyaoChannel = 'web' | 'onebot11' | 'schedule' | 'internal'
export type XingyaoRole = 'owner' | 'friend' | 'guest'
export type MemoryKind = 'episodic' | 'semantic' | 'procedural'
export type MemoryScope = 'global' | 'owner' | 'relation'
export type MemorySourceChannel = XingyaoChannel | 'manual'

export interface XingyaoStatus {
  identityRevision: number
  relationCount: number
  modules: string[]
}

export interface XingyaoIdentity {
  subjectId: string
  name: string
  personality: string
  values: string
  languageStyle: string
  guardrails: string
  revision: number
  updatedAt: number
}

export interface XingyaoIdentityInput {
  name: string
  personality: string
  values: string
  languageStyle: string
  guardrails: string
}

export interface XingyaoPersonaPreset {
  id: string
  title: string
  description: string
  systemPrompt: string
  identity: XingyaoIdentityInput
  updatedAt: number
}

export interface XingyaoPersonaLibrary {
  activePresetId: string
  presets: XingyaoPersonaPreset[]
  effectiveSystemPrompt: string
}

export interface XingyaoPersonaSaveInput {
  id?: string | undefined
  title: string
  description: string
  systemPrompt: string
  identity: XingyaoIdentityInput
}

export type XingyaoSessionRouteScope =
  | 'desktop_default'
  | 'qq_friend_default'
  | 'qq_group_default'
  | 'qq_friend'
  | 'qq_group'
  | 'session'

export interface XingyaoSessionFallbackModel {
  provider: string
  model: string
}

export interface XingyaoSessionOverrideRule {
  id: string
  scope: XingyaoSessionRouteScope
  targetId: string
  label: string
  enabled: boolean
  personaId: string | null
  provider: string | null
  model: string | null
  fallbackModels?: XingyaoSessionFallbackModel[]
  updatedAt: number
}

export interface XingyaoSessionRouteSaveInput {
  id?: string | undefined
  scope: XingyaoSessionRouteScope
  targetId: string
  label: string
  enabled: boolean
  personaId: string | null
  provider: string | null
  model: string | null
  fallbackModels?: XingyaoSessionFallbackModel[]
}

export interface XingyaoSessionRoutesView {
  rules: XingyaoSessionOverrideRule[]
}

export type XingyaoLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface XingyaoRuntimeLogEntry {
  id: number
  time: number
  level: XingyaoLogLevel
  source: string
  text: string
}

export interface XingyaoRuntimeLogsView {
  entries: XingyaoRuntimeLogEntry[]
  total: number
  sources: string[]
  levelCounts: Record<XingyaoLogLevel, number>
}

export interface XingyaoTelemetryCallRecord {
  id: number
  time: number
  sessionId: string
  channel: 'desktop' | 'qq_friend' | 'qq_group'
  provider: string
  model: string
  latencyMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  totalTokens: number
}

export interface XingyaoTelemetryModelSummary {
  provider: string
  model: string
  callCount: number
  avgLatencyMs: number
  minLatencyMs: number
  maxLatencyMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  totalTokens: number
  lastCallAt: number
}

export interface XingyaoTelemetryView {
  totals: {
    callCount: number
    avgLatencyMs: number
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    totalTokens: number
  }
  byModel: XingyaoTelemetryModelSummary[]
  recentCalls: XingyaoTelemetryCallRecord[]
}

export interface XingyaoApiPingTarget {
  provider: string
  model: string
}

export interface XingyaoApiPingResult {
  provider: string
  model: string
  ok: boolean
  ttftMs: number | null
  latencyMs: number
  preview: string
  error: string | null
  inputTokens: number | null
  outputTokens: number | null
  checkedAt: number
}

export interface XingyaoRelation {
  channel: XingyaoChannel
  accountId: string
  externalUserId: string
  relationId: string
  role: XingyaoRole
  displayName: string
  lastSeenAt: number | null
  interactionCount: number
}

export interface XingyaoRelationInput {
  channel: XingyaoChannel
  accountId: string
  externalUserId: string
  relationId: string
  role: XingyaoRole
  displayName: string
}

export interface XingyaoMemory {
  readonly revision?: number | undefined
  readonly forgotten?: boolean | undefined
  readonly provenance?: { readonly source: string; readonly sourceId: string } | undefined
  id: string
  kind: MemoryKind
  scope: MemoryScope
  relationId: string | null
  content: string
  tags: string[]
  importance: number
  sourceChannel: MemorySourceChannel
  sourceSessionId: string | null
  archived: boolean
  createdAt: number
  updatedAt: number
}

export interface XingyaoMemoryQuery {
  scope?: MemoryScope | undefined
  relationId?: string | undefined
  kind?: MemoryKind | undefined
  q?: string | undefined
  includeArchived?: boolean | undefined
}

export interface XingyaoMemoryInput {
  readonly expectedRevision?: number | undefined
  readonly requestId?: string | undefined
  id?: string | undefined
  kind: MemoryKind
  scope: MemoryScope
  relationId?: string | null | undefined
  content: string
  tags?: string[] | undefined
  importance?: number | undefined
  sourceChannel?: MemorySourceChannel | undefined
  sourceSessionId?: string | null | undefined
  archived?: boolean | undefined
}

export interface XingyaoMemorySettings {
  consolidationEnabled: boolean
  consolidationProvider: string
  consolidationModel: string
  idleConsolidationMinutes: number
  minTurnsToConsolidate: number
  obsidianWriteBack: boolean
  obsidianDir: string
  relationEpisodicTtlDays: number
  compactionMaxThresholdTokens: number
  compactionRetainTokens: number
  compactionSummaryStyle: 'companion' | 'coding'
  compactionProvider: string
  compactionModel: string
  groupBufferMaxMessages: number
  groupBufferWindowMinutes: number
}

export type XingyaoMemorySettingsInput = Partial<Omit<XingyaoMemorySettings, 'obsidianDir'>>

export interface XingyaoApiError {
  status: number
  code: string
  message: string
  field: string | null
}

export type XingyaoApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: XingyaoApiError }

export interface XingyaoApiClient {
  getStatus(): Promise<XingyaoApiResult<XingyaoStatus>>
  getIdentity(): Promise<XingyaoApiResult<XingyaoIdentity>>
  updateIdentity(input: XingyaoIdentityInput): Promise<XingyaoApiResult<XingyaoIdentity>>
  listRelations(): Promise<XingyaoApiResult<XingyaoRelation[]>>
  bindRelation(input: XingyaoRelationInput): Promise<XingyaoApiResult<XingyaoRelation>>
  listMemories(query?: XingyaoMemoryQuery): Promise<XingyaoApiResult<XingyaoMemory[]>>
  saveMemory(input: XingyaoMemoryInput): Promise<XingyaoApiResult<XingyaoMemory>>
  deleteMemory(id: string, expectedRevision?: number): Promise<XingyaoApiResult<unknown>>
  getMemorySettings?: () => Promise<XingyaoApiResult<XingyaoMemorySettings>>
  updateMemorySettings?: (input: XingyaoMemorySettingsInput) => Promise<XingyaoApiResult<XingyaoMemorySettings>>
  getPersonas?: () => Promise<XingyaoApiResult<XingyaoPersonaLibrary>>
  savePersona?: (preset: XingyaoPersonaSaveInput) => Promise<XingyaoApiResult<XingyaoPersonaLibrary>>
  activatePersona?: (id: string) => Promise<XingyaoApiResult<XingyaoPersonaLibrary>>
  deletePersona?: (id: string) => Promise<XingyaoApiResult<XingyaoPersonaLibrary>>
  getSessionRoutes?: () => Promise<XingyaoApiResult<XingyaoSessionRoutesView>>
  inspectSessionSettings?: (id: string) => Promise<XingyaoApiResult<XingyaoSessionSettingsPreview>>
  saveSessionRoute?: (rule: XingyaoSessionRouteSaveInput) => Promise<XingyaoApiResult<XingyaoSessionRoutesView>>
  deleteSessionRoute?: (id: string) => Promise<XingyaoApiResult<XingyaoSessionRoutesView>>
  getRuntimeLogs?: (query?: { level?: XingyaoLogLevel | 'all'; source?: string; q?: string; limit?: number; sinceId?: number }) => Promise<XingyaoApiResult<XingyaoRuntimeLogsView>>
  clearRuntimeLogs?: () => Promise<XingyaoApiResult<XingyaoRuntimeLogsView>>
  getTelemetry?: () => Promise<XingyaoApiResult<XingyaoTelemetryView>>
  clearTelemetry?: () => Promise<XingyaoApiResult<XingyaoTelemetryView>>
  getModuleUsage?: () => Promise<XingyaoApiResult<Record<string, { bytes: number; complete: boolean }>>>
  getModuleLayout?: () => Promise<XingyaoApiResult<ModuleLayout>>
  updateModuleLayout?: (layout: ModuleLayout) => Promise<XingyaoApiResult<ModuleLayout>>
  pingApis?: (
    targets: XingyaoApiPingTarget[],
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<XingyaoApiResult<{ results: XingyaoApiPingResult[] }>>
}

/** Saved order and optional manual tile sizes. */
export interface ModuleLayout {
  order: ModuleId[]
  sizes: Partial<Record<ModuleId, ModuleTileSize>>
}

/** Built-in modules shown on the Hoshiori board. */
export type ModuleId = 'memory' | 'rag' | 'qq' | 'bridge' | 'memes' | 'search'
/** Standard grid sizes before responsive reduction. */
export type ModuleTileSize = 'small' | 'wide' | 'large'

const BASE = '/api/hoshiori/xingyao'

/** Resolved persona and model settings for one Session. */
export interface XingyaoSessionSettingsPreview {
  personaId: string
  personaRule?: string
  provider?: string
  model?: string
  modelRule?: string
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  path: string,
  init?: RequestInit,
): Promise<XingyaoApiResult<T>> {
  let response: Response
  try {
    response = await fetchImpl(`${BASE}${path}`, {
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
    return {
      ok: false,
      error: {
        status: response.status,
        code: response.status === 404 ? 'ROUTE_NOT_MOUNTED' : 'NON_JSON_RESPONSE',
        message: response.status === 404
          ? '当前 Profile 未挂载星瑶主体（xingyao-core / xingyao-memory）接口。'
          : `请求失败（HTTP ${response.status}）。`,
        field: null,
      },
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
    if (envelope.ok === true) return { ok: true, data: envelope.data }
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

/** Create the browser HTTP client for Xingyao Core and Xingyao Memory APIs. */
export function createXingyaoApiClient(
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): XingyaoApiClient {
  return {
    getStatus: () => requestJson<XingyaoStatus>(fetchImpl, '/status', { method: 'GET' }),
    getIdentity: () => requestJson<XingyaoIdentity>(fetchImpl, '/identity', { method: 'GET' }),
    updateIdentity: input => requestJson<XingyaoIdentity>(fetchImpl, '/identity', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    listRelations: () => requestJson<XingyaoRelation[]>(fetchImpl, '/relations', { method: 'GET' }),
    bindRelation: input => requestJson<XingyaoRelation>(fetchImpl, '/relations', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    listMemories: (query) => {
      const params = new URLSearchParams()
      if (query?.scope !== undefined) params.set('scope', query.scope)
      if (query?.relationId !== undefined && query.relationId.trim().length > 0) {
        params.set('relationId', query.relationId.trim())
      }
      if (query?.kind !== undefined) params.set('kind', query.kind)
      if (query?.q !== undefined && query.q.trim().length > 0) params.set('q', query.q.trim())
      if (query?.includeArchived !== undefined) {
        params.set('includeArchived', query.includeArchived ? 'true' : 'false')
      }
      const qs = params.toString()
      return requestJson<XingyaoMemory[]>(fetchImpl, `/memories${qs.length > 0 ? `?${qs}` : ''}`, { method: 'GET' })
    },
    saveMemory: (input) => {
      const payload: Record<string, unknown> = {
        kind: input.kind,
        scope: input.scope,
        content: input.content,
      }
      if (input.id !== undefined) payload.id = input.id
      if (input.expectedRevision !== undefined) payload.expectedRevision = input.expectedRevision
      if (input.requestId !== undefined) payload.requestId = input.requestId
      if (input.scope === 'relation') {
        payload.relationId = input.relationId ?? ''
      } else {
        payload.relationId = null
      }
      if (input.tags !== undefined) payload.tags = input.tags
      if (input.importance !== undefined) payload.importance = input.importance
      if (input.sourceChannel !== undefined) payload.sourceChannel = input.sourceChannel
      if (input.sourceSessionId !== undefined) payload.sourceSessionId = input.sourceSessionId
      if (input.archived !== undefined) payload.archived = input.archived
      return requestJson<XingyaoMemory>(fetchImpl, '/memories', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    deleteMemory: (id, revision) => requestJson<unknown>(fetchImpl, `/memories?id=${encodeURIComponent(id)}${revision === undefined ? '' : '&expectedRevision=' + revision}`, {
      method: 'DELETE',
    }),
    getMemorySettings: () => requestJson<XingyaoMemorySettings>(fetchImpl, '/memory-settings', {
      method: 'GET',
    }),
    updateMemorySettings: input => requestJson<XingyaoMemorySettings>(fetchImpl, '/memory-settings', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    getPersonas: () => requestJson<XingyaoPersonaLibrary>(fetchImpl, '/personas', {
      method: 'GET',
    }),
    savePersona: preset => requestJson<XingyaoPersonaLibrary>(fetchImpl, '/personas', {
      method: 'POST',
      body: JSON.stringify({ action: 'save', preset }),
    }),
    activatePersona: id => requestJson<XingyaoPersonaLibrary>(fetchImpl, '/personas', {
      method: 'POST',
      body: JSON.stringify({ action: 'activate', id }),
    }),
    deletePersona: id => requestJson<XingyaoPersonaLibrary>(fetchImpl, '/personas', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', id }),
    }),
    getSessionRoutes: () => requestJson<XingyaoSessionRoutesView>(fetchImpl, '/session-routes', {
      method: 'GET',
    }),
    saveSessionRoute: rule => requestJson<XingyaoSessionRoutesView>(fetchImpl, '/session-routes', {
      method: 'POST',
      body: JSON.stringify({ action: 'save', rule }),
    }),
    deleteSessionRoute: id => requestJson<XingyaoSessionRoutesView>(fetchImpl, '/session-routes', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', id }),
    }),
    getRuntimeLogs: (query) => {
      const params = new URLSearchParams()
      if (query?.level !== undefined && query.level !== 'all') params.set('level', query.level)
      if (query?.source !== undefined && query.source.trim().length > 0) params.set('source', query.source.trim())
      if (query?.q !== undefined && query.q.trim().length > 0) params.set('q', query.q.trim())
      if (query?.limit !== undefined) params.set('limit', String(query.limit))
      if (query?.sinceId !== undefined && query.sinceId > 0) params.set('sinceId', String(query.sinceId))
      const qs = params.toString()
      return requestJson<XingyaoRuntimeLogsView>(fetchImpl, `/logs${qs.length > 0 ? `?${qs}` : ''}`, { method: 'GET' })
    },
    clearRuntimeLogs: () => requestJson<XingyaoRuntimeLogsView>(fetchImpl, '/logs', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear' }),
    }),
    getTelemetry: () => requestJson<XingyaoTelemetryView>(fetchImpl, '/telemetry', { method: 'GET' }),
    clearTelemetry: () => requestJson<XingyaoTelemetryView>(fetchImpl, '/telemetry', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear' }),
    }),
    getModuleUsage: () => requestJson(fetchImpl, '/module-usage', { method: 'GET' }),
    inspectSessionSettings: id => requestJson(fetchImpl, `/session-settings?session=${encodeURIComponent(id)}`, { method: 'GET' }),
    getModuleLayout: () => requestJson(fetchImpl, '/module-layout', { method: 'GET' }),
    updateModuleLayout: layout => requestJson(fetchImpl, '/module-layout', { method: 'POST', body: JSON.stringify(layout) }),
    pingApis: (targets, options) => requestJson<{ results: XingyaoApiPingResult[] }>(fetchImpl, '/api-ping', {
      method: 'POST',
      body: JSON.stringify({ targets, timeoutMs: options?.timeoutMs }),
      signal: options?.signal ?? null,
    }),
  }
}

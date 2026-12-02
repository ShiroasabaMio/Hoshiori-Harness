/**
 * Client for Hoshiori Xingyao Core & Xingyao Memory Host HTTP APIs.
 * Strictly follows `packages/experimental/xingyao-core/src/api.ts`
 * and `packages/experimental/xingyao-memory/src/api.ts`.
 */

export type XingyaoChannel = 'web' | 'onebot11' | 'schedule' | 'internal'
export type XingyaoRole = 'owner' | 'friend' | 'guest'
export type MemoryKind = 'episodic' | 'semantic' | 'procedural'
export type MemoryScope = 'global' | 'owner' | 'relation'
export type MemorySourceChannel = XingyaoChannel | 'manual'

export interface XingyaoStatus {
  subjectId: string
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
  deleteMemory(id: string): Promise<XingyaoApiResult<unknown>>
}

const BASE = '/api/hoshiori/xingyao'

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
        message: err instanceof Error ? err.message : '无法连接到 Hoshiori 宿主服务。',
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
    deleteMemory: id => requestJson<unknown>(fetchImpl, `/memories?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  }
}

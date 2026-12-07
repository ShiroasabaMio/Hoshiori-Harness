/**
 * Pluggable third-party web search provider service for Hoshiori.
 * Registers into DSH's native `ctx.web` search registry (`id: 'hoshiori-web-search'`)
 * and exposes `/api/hoshiori/web-search/*` for UI configuration and live testing.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import type { WebSearchRequest, WebSearchResult } from '@deepseek-ai/dsh-web'
import { ZodError, z } from 'zod'
import {
  executeThirdPartySearch,
  getSearchPreset,
  SEARCH_PROVIDER_PRESETS,
  type SearchProviderPreset,
  type ThirdPartySearchProviderKind,
} from './providers.ts'

export { SEARCH_PROVIDER_PRESETS, getSearchPreset } from './providers.ts'
export type { SearchProviderPreset, ThirdPartySearchProviderKind } from './providers.ts'

const providerEnum = z.enum(['none', 'tavily', 'bocha', 'brave', 'serper', 'exa', 'searxng', 'custom'])

const persistedConfigSchema = z.strictObject({
  enabled: z.boolean().default(true),
  provider: providerEnum.default('none'),
  baseUrl: z.string().trim().max(512).default(''),
  apiKeyEnv: z.string().trim().max(128).default(''),
  customMethod: z.enum(['POST', 'GET']).default('POST'),
  customAuthHeader: z.string().trim().max(64).default('Authorization'),
  maxResults: z.number().int().min(1).max(20).default(5),
  timeoutMs: z.number().int().min(1_000).max(60_000).default(15_000),
})

export type HoshioriWebSearchStoredConfig = z.infer<typeof persistedConfigSchema>

/** Explicit non-defaulted PATCH schema so omitted fields never reset existing config. */
export const webSearchConfigPatchSchema = z.strictObject({
  enabled: z.boolean().optional(),
  provider: providerEnum.optional(),
  baseUrl: z.string().trim().max(512).optional(),
  apiKeyEnv: z.string().trim().max(128).optional(),
  apiKey: z.string().trim().max(512).optional(),
  clearApiKey: z.boolean().optional(),
  customMethod: z.enum(['POST', 'GET']).optional(),
  customAuthHeader: z.string().trim().max(64).optional(),
  maxResults: z.number().int().min(1).max(20).optional(),
  timeoutMs: z.number().int().min(1_000).max(60_000).optional(),
})

export type HoshioriWebSearchConfigPatch = z.infer<typeof webSearchConfigPatchSchema>

export interface HoshioriWebSearchPublicConfig {
  readonly enabled: boolean
  readonly provider: ThirdPartySearchProviderKind
  readonly baseUrl: string
  readonly apiKeyEnv: string
  readonly hasApiKey: boolean
  readonly apiKeyHint: string
  readonly customMethod: 'POST' | 'GET'
  readonly customAuthHeader: string
  readonly maxResults: number
  readonly timeoutMs: number
}

export interface HoshioriWebSearchStatus {
  readonly providerId: 'hoshiori-web-search'
  readonly available: boolean
  readonly config: HoshioriWebSearchPublicConfig
  readonly presets: readonly SearchProviderPreset[]
}

export interface HoshioriWebSearchTestResult {
  readonly ok: boolean
  readonly provider: ThirdPartySearchProviderKind
  readonly latencyMs: number
  readonly resultCount: number
  readonly preview: string
  readonly error: string | null
}

export interface HoshioriWebSearchServiceOptions {
  /** Override storage directory (used in tests). */
  readonly storageDir?: string
  /** Optional custom fetch implementation (used in tests). */
  readonly fetchImpl?: typeof fetch
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hoshioriWebSearch: HoshioriWebSearchService
  }
}

function normalizeEndpointKey(provider: ThirdPartySearchProviderKind, rawBaseUrl: string): string {
  if (provider === 'none') return 'none'
  const preset = getSearchPreset(provider)
  const effective = rawBaseUrl.trim() || preset?.defaultBaseUrl || ''
  try {
    const parsed = new URL(effective)
    return `${provider}::${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/u, '')}`
  } catch {
    return `${provider}::${effective.replace(/\/+$/u, '').toLowerCase()}`
  }
}

function maskKeyHint(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length === 0) return ''
  if (trimmed.length <= 6) return '***'
  return `${trimmed.slice(0, 3)}…${trimmed.slice(-4)}`
}

const API_BASE = '/api/hoshiori/web-search'
const JSON_HEADERS = { 'Cache-Control': 'no-store' }

const testInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(200).optional(),
})

function apiFailure(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: JSON_HEADERS })
}

function registerWebSearchApi(
  ctx: Context,
  connection: HostConnectionHandle,
  service: HoshioriWebSearchService,
): void {
  const route = (suffix: string, methods: ConnectionFetchMethod[], handle: (request: Request) => unknown) => {
    connection.fetch.register({
      path: `${API_BASE}/${suffix}`,
      methods,
      requestBody: 'buffered',
      async fetch(request) {
        if (request.method === 'POST' && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          return apiFailure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
        }
        try {
          const result = await handle(request)
          return Response.json({ ok: true, data: result }, { headers: JSON_HEADERS })
        } catch (error) {
          if (error instanceof ZodError) {
            return apiFailure(400, 'INVALID_INPUT', error.issues[0]?.message ?? 'Invalid input.')
          }
          ctx.logger.warn('Hoshiori web search API request failed: %s', String(error))
          return apiFailure(400, 'SEARCH_ERROR', error instanceof Error ? error.message : String(error))
        }
      },
    })
  }

  route('status', ['GET'], () => service.getStatus())
  route('config', ['POST'], async (request) => {
    const body = webSearchConfigPatchSchema.parse(await request.json())
    return await service.updateConfig(body)
  })
  route('test', ['POST'], async (request) => {
    const raw = await request.json().catch(() => ({}))
    const body = testInputSchema.parse(raw)
    return await service.testSearch(body.query)
  })
}

export default class HoshioriWebSearchService extends Service {
  static inject: string[] = ['web']

  private config: HoshioriWebSearchStoredConfig = persistedConfigSchema.parse({})
  private boundSecret: { bindingKey: string; apiKey: string } | null = null
  private readonly configPath: string
  private readonly secretPath: string
  private readonly fetchImpl: typeof fetch | undefined
  private writes = Promise.resolve()

  constructor(ctx: Context, options: HoshioriWebSearchServiceOptions = {}) {
    super(ctx, 'hoshioriWebSearch')
    const profileCtx = (ctx as unknown as { get?: (name: string) => unknown }).get?.('profileContext') as { dir?: string; home?: string } | undefined
    const root = options.storageDir?.trim()
      || (profileCtx?.dir ? join(profileCtx.dir, 'hoshiori-web-search') : undefined)
      || join(profileCtx?.home || process.env.DSH_HOME || join(homedir(), '.hoshiori'), 'storages')
    this.configPath = join(root, 'hoshiori_web_search_config.json')
    this.secretPath = join(root, '.hoshiori_web_search_secret.json')
    this.fetchImpl = options.fetchImpl
  }

  protected async [Service.init](): Promise<void> {
    await this.load()
    const disposeProvider = this.ctx.web.registerSearchProvider({
      id: 'hoshiori-web-search',
      title: '第三方联网搜索 (Hoshiori)',
      description: {
        en: 'Third-party web search configured in Hoshiori (Tavily, Bocha, Brave, Serper, Exa, SearXNG, or custom endpoint).',
        zh: '在星瑶空间配置的第三方联网搜索（支持 Tavily、博查、Brave、Serper、Exa、SearXNG 及自定义接口）。',
      },
      available: () => this.isAvailable(),
      ready: async () => this.isAvailable(),
      search: (request: WebSearchRequest, signal?: AbortSignal) => this.search(request, signal),
    })
    this.ctx.effect(() => disposeProvider)
    this.ctx.inject(['connection'], (scoped) => {
      registerWebSearchApi(scoped, scoped.connection, this)
    })
  }

  private async load(): Promise<void> {
    try {
      const raw = await readFile(this.configPath, 'utf8')
      const parsed = persistedConfigSchema.safeParse(JSON.parse(raw))
      if (parsed.success) this.config = parsed.data
    } catch {
      // No saved config yet.
    }
    try {
      const rawSec = await readFile(this.secretPath, 'utf8')
      const parsedSec = JSON.parse(rawSec) as { bindingKey?: unknown; apiKey?: unknown }
      if (typeof parsedSec.bindingKey === 'string' && typeof parsedSec.apiKey === 'string' && parsedSec.apiKey.length > 0) {
        this.boundSecret = { bindingKey: parsedSec.bindingKey, apiKey: parsedSec.apiKey }
      }
    } catch {
      // No secret saved yet.
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.configPath), { recursive: true })
    await writeFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, 'utf8')
    const secretPayload = this.boundSecret ?? { bindingKey: '', apiKey: '' }
    await writeFile(this.secretPath, `${JSON.stringify(secretPayload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  }

  private effectiveBaseUrl(): string {
    if (this.config.provider === 'none') return ''
    return this.config.baseUrl.trim() || getSearchPreset(this.config.provider)?.defaultBaseUrl || ''
  }

  private effectiveApiKeyEnv(): string {
    if (this.config.provider === 'none') return ''
    const explicit = this.config.apiKeyEnv.trim()
    if (explicit.length > 0) return explicit
    const isCustomEndpoint = this.config.baseUrl.trim().length > 0
      && normalizeEndpointKey(this.config.provider, this.config.baseUrl)
        !== normalizeEndpointKey(this.config.provider, '')
    if (isCustomEndpoint) return ''
    return getSearchPreset(this.config.provider)?.defaultApiKeyEnv ?? ''
  }

  private activeBoundKey(): string {
    if (!this.boundSecret || this.config.provider === 'none') return ''
    const current = normalizeEndpointKey(this.config.provider, this.config.baseUrl)
    return this.boundSecret.bindingKey === current ? this.boundSecret.apiKey : ''
  }

  private resolveApiKey(): string | undefined {
    const bound = this.activeBoundKey()
    if (bound.length > 0) return bound
    const envName = this.effectiveApiKeyEnv()
    const fromEnv = envName ? process.env[envName]?.trim() : undefined
    return fromEnv && fromEnv.length > 0 ? fromEnv : undefined
  }

  isAvailable(): boolean {
    if (!this.config.enabled || this.config.provider === 'none') return false
    if (this.effectiveBaseUrl().length === 0) return false
    const preset = getSearchPreset(this.config.provider)
    if (preset?.requiresApiKey) {
      return this.resolveApiKey() !== undefined
    }
    return true
  }

  getStatus(): HoshioriWebSearchStatus {
    const resolvedKey = this.resolveApiKey() ?? ''
    return Object.freeze({
      providerId: 'hoshiori-web-search',
      available: this.isAvailable(),
      config: Object.freeze({
        enabled: this.config.enabled,
        provider: this.config.provider,
        baseUrl: this.config.baseUrl,
        apiKeyEnv: this.config.apiKeyEnv,
        hasApiKey: resolvedKey.length > 0,
        apiKeyHint: maskKeyHint(resolvedKey),
        customMethod: this.config.customMethod,
        customAuthHeader: this.config.customAuthHeader,
        maxResults: this.config.maxResults,
        timeoutMs: this.config.timeoutMs,
      }),
      presets: SEARCH_PROVIDER_PRESETS,
    })
  }

  /**
   * Apply an owner settings patch in save order.
   * @param patch - Edited fields. Disabling preserves the configured endpoint and secret.
   * @returns Saved provider status.
   */
  updateConfig(patch: HoshioriWebSearchConfigPatch): Promise<HoshioriWebSearchStatus> {
    const save = this.writes.then(() => this.applyConfig(patch))
    this.writes = save.then(() => undefined, () => undefined)
    return save
  }

  private async applyConfig(patch: HoshioriWebSearchConfigPatch): Promise<HoshioriWebSearchStatus> {
    const clean = webSearchConfigPatchSchema.parse(patch)
    const prevBinding = normalizeEndpointKey(this.config.provider, this.config.baseUrl)
    const nextProvider = clean.provider ?? this.config.provider
    const nextBaseUrl = clean.baseUrl ?? this.config.baseUrl
    if (nextBaseUrl.trim().length > 0) {
      let parsedUrl: URL
      try {
        parsedUrl = new URL(nextBaseUrl.trim())
      } catch {
        throw new ZodError([{
          code: 'custom',
          path: ['baseUrl'],
          message: '搜索接口地址必须是以 http:// 或 https:// 开头的合法 URL。',
        }])
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new ZodError([{
          code: 'custom',
          path: ['baseUrl'],
          message: '搜索接口地址仅支持 http:// 或 https:// 协议。',
        }])
      }
    }
    const nextBinding = normalizeEndpointKey(nextProvider, nextBaseUrl)
    const endpointChanged = prevBinding !== nextBinding

    const nextApiKeyEnv = clean.apiKeyEnv !== undefined
      ? clean.apiKeyEnv
      : endpointChanged
        ? ''
        : this.config.apiKeyEnv

    this.config = persistedConfigSchema.parse({
      enabled: clean.enabled ?? this.config.enabled,
      provider: nextProvider,
      baseUrl: nextBaseUrl,
      apiKeyEnv: nextApiKeyEnv,
      customMethod: clean.customMethod ?? this.config.customMethod,
      customAuthHeader: clean.customAuthHeader ?? this.config.customAuthHeader,
      maxResults: clean.maxResults ?? this.config.maxResults,
      timeoutMs: clean.timeoutMs ?? this.config.timeoutMs,
    })

    const suppliedKey = clean.apiKey?.trim() ?? ''
    if (nextProvider === 'none' || clean.clearApiKey === true) {
      this.boundSecret = null
    } else if (suppliedKey.length > 0) {
      this.boundSecret = { bindingKey: nextBinding, apiKey: suppliedKey }
    } else if (endpointChanged) {
      this.boundSecret = null
    }

    await this.persist()
    return this.getStatus()
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    if (!this.config.enabled || this.config.provider === 'none') {
      throw new Error('尚未启用第三方联网搜索。')
    }
    const maxResults = Math.max(1, Math.min(20, request.maxResults ?? this.config.maxResults))
    return await executeThirdPartySearch({
      provider: this.config.provider,
      baseUrl: this.effectiveBaseUrl(),
      apiKey: this.resolveApiKey(),
      customMethod: this.config.customMethod,
      customAuthHeader: this.config.customAuthHeader,
      query: request.query,
      maxResults,
      timeoutMs: this.config.timeoutMs,
      signal,
      fetchImpl: this.fetchImpl,
    })
  }

  async testSearch(query: string = 'DeepSeek'): Promise<HoshioriWebSearchTestResult> {
    const started = performance.now()
    try {
      const result = await this.search({ query, maxResults: 3 })
      const first = result.sources[0]
      const preview = result.content?.slice(0, 120)
        || (first ? `${first.title ?? first.url}` : '搜索成功，但返回 0 条结果')
      return Object.freeze({
        ok: true,
        provider: this.config.provider,
        latencyMs: Math.round(performance.now() - started),
        resultCount: result.sources.length,
        preview,
        error: null,
      })
    } catch (error) {
      return Object.freeze({
        ok: false,
        provider: this.config.provider,
        latencyMs: Math.round(performance.now() - started),
        resultCount: 0,
        preview: '',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

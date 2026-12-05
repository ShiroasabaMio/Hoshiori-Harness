/**
 * Third-party web search provider adapters for Hoshiori:
 * Tavily, Bocha (博查), Brave Search, Serper, Exa, SearXNG, and Custom JSON endpoints.
 */

import { WebError, type WebSearchResult, type WebSearchSource } from '@deepseek-ai/dsh-web'

export type ThirdPartySearchProviderKind =
  | 'none'
  | 'tavily'
  | 'bocha'
  | 'brave'
  | 'serper'
  | 'exa'
  | 'searxng'
  | 'custom'

export interface SearchProviderPreset {
  readonly id: Exclude<ThirdPartySearchProviderKind, 'none'>
  readonly label: string
  readonly defaultBaseUrl: string
  readonly defaultApiKeyEnv: string
  readonly requiresApiKey: boolean
  readonly hint: string
}

export const SEARCH_PROVIDER_PRESETS: readonly SearchProviderPreset[] = Object.freeze([
  {
    id: 'tavily',
    label: 'Tavily（AI 联网搜索）',
    defaultBaseUrl: 'https://api.tavily.com/search',
    defaultApiKeyEnv: 'TAVILY_API_KEY',
    requiresApiKey: true,
    hint: '专为 AI 优化的联网搜索，直接返回摘要与网页正文，免费额度友好。',
  },
  {
    id: 'bocha',
    label: '博查 Bocha（国内中文直连）',
    defaultBaseUrl: 'https://api.bochaai.com/v1/web-search',
    defaultApiKeyEnv: 'BOCHA_API_KEY',
    requiresApiKey: true,
    hint: '国内直连、中文网页搜索效果优秀，支持自动摘要。',
  },
  {
    id: 'brave',
    label: 'Brave Search',
    defaultBaseUrl: 'https://api.search.brave.com/res/v1/web/search',
    defaultApiKeyEnv: 'BRAVE_API_KEY',
    requiresApiKey: true,
    hint: '独立索引的隐私搜索引擎，全球英文与技术资料覆盖全。',
  },
  {
    id: 'serper',
    label: 'Serper（Google 搜索）',
    defaultBaseUrl: 'https://google.serper.dev/search',
    defaultApiKeyEnv: 'SERPER_API_KEY',
    requiresApiKey: true,
    hint: '快速稳定的 Google 搜索结果 API。',
  },
  {
    id: 'exa',
    label: 'Exa（语义搜索）',
    defaultBaseUrl: 'https://api.exa.ai/search',
    defaultApiKeyEnv: 'EXA_API_KEY',
    requiresApiKey: true,
    hint: '擅长语义检索论文、技术文档与深度内容。',
  },
  {
    id: 'searxng',
    label: 'SearXNG（自建免 Key）',
    defaultBaseUrl: 'http://127.0.0.1:8080/search',
    defaultApiKeyEnv: '',
    requiresApiKey: false,
    hint: '连接本机或自建 SearXNG 实例（需开启 JSON 输出），无需 API Key。',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    defaultBaseUrl: '',
    defaultApiKeyEnv: '',
    requiresApiKey: false,
    hint: '接入任意自建或第三方搜索中转接口，支持自定义请求方式与鉴权头。',
  },
])

export function getSearchPreset(kind: ThirdPartySearchProviderKind): SearchProviderPreset | undefined {
  if (kind === 'none') return undefined
  return SEARCH_PROVIDER_PRESETS.find(p => p.id === kind)
}

export interface ResolvedSearchCall {
  readonly provider: Exclude<ThirdPartySearchProviderKind, 'none'>
  readonly baseUrl: string
  readonly apiKey: string | undefined
  readonly customMethod: 'POST' | 'GET'
  readonly customAuthHeader: string
  readonly query: string
  readonly maxResults: number
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
  readonly fetchImpl?: typeof fetch | undefined
}

function combineSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (external === undefined) return timeoutSignal
  return AbortSignal.any([timeoutSignal, external])
}

function cleanString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function normalizeSource(raw: unknown): WebSearchSource | undefined {
  const obj = asRecord(raw)
  if (!obj) return undefined
  const url = cleanString(obj.url ?? obj.link ?? obj.href, 2048)
  if (url === undefined) return undefined
  const title = cleanString(obj.title ?? obj.name, 300)
  const snippet = cleanString(obj.snippet ?? obj.description ?? obj.content, 600)
  const summary = cleanString(obj.summary ?? obj.text ?? obj.raw_content, 1600)
  const publishedAt = cleanString(obj.published_date ?? obj.publishedDate ?? obj.datePublished ?? obj.age, 80)
  return {
    url,
    ...(title === undefined ? {} : { title }),
    ...(snippet === undefined ? {} : { snippet }),
    ...(summary === undefined ? {} : { summary }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
  }
}

function extractGenericSources(data: unknown): { content?: string; sources: WebSearchSource[] } {
  const root = asRecord(data)
  if (!root) return { sources: [] }
  const answer = cleanString(root.answer ?? root.summary ?? root.content, 2000)
  const nestedData = asRecord(root.data)
  const webPages = asRecord(nestedData?.webPages ?? root.webPages)
  const webBlock = asRecord(root.web)
  const candidates: unknown[] = [
    root.results,
    root.organic,
    root.items,
    webPages?.value,
    webBlock?.results,
    nestedData?.results,
    root.data,
  ]
  const rawList = candidates.find(Array.isArray) as unknown[] | undefined
  const sources = (rawList ?? [])
    .map(normalizeSource)
    .filter((s): s is WebSearchSource => s !== undefined)
  return {
    ...(answer === undefined ? {} : { content: answer }),
    sources,
  }
}

/** Execute one third-party web search call and normalize it into DSH's `WebSearchResult`. */
export async function executeThirdPartySearch(call: ResolvedSearchCall): Promise<WebSearchResult> {
  const fetchFn = call.fetchImpl ?? fetch
  const signal = combineSignal(call.timeoutMs, call.signal)
  const baseUrl = call.baseUrl.trim()
  if (baseUrl.length === 0) {
    throw new WebError('请先配置第三方联网搜索接口地址（Base URL）。', 'WEB_PROVIDER_UNAVAILABLE')
  }
  const preset = getSearchPreset(call.provider)
  if (preset?.requiresApiKey && !call.apiKey) {
    throw new WebError(`未配置 ${preset.label} 的 API Key。`, 'WEB_PROVIDER_UNAVAILABLE')
  }

  let url = baseUrl
  let init: RequestInit

  switch (call.provider) {
    case 'tavily': {
      init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: call.apiKey,
          query: call.query,
          max_results: call.maxResults,
          include_answer: true,
        }),
        signal,
      }
      break
    }
    case 'bocha': {
      init = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${call.apiKey}`,
        },
        body: JSON.stringify({
          query: call.query,
          count: call.maxResults,
          summary: true,
        }),
        signal,
      }
      break
    }
    case 'brave': {
      const u = new URL(baseUrl)
      u.searchParams.set('q', call.query)
      u.searchParams.set('count', String(call.maxResults))
      url = u.toString()
      init = {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': call.apiKey ?? '',
        },
        signal,
      }
      break
    }
    case 'serper': {
      init = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': call.apiKey ?? '',
        },
        body: JSON.stringify({
          q: call.query,
          num: call.maxResults,
        }),
        signal,
      }
      break
    }
    case 'exa': {
      init = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': call.apiKey ?? '',
        },
        body: JSON.stringify({
          query: call.query,
          numResults: call.maxResults,
          contents: { text: { maxCharacters: 1200 } },
        }),
        signal,
      }
      break
    }
    case 'searxng': {
      const u = new URL(baseUrl)
      u.searchParams.set('q', call.query)
      u.searchParams.set('format', 'json')
      url = u.toString()
      init = {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(call.apiKey ? { Authorization: `Bearer ${call.apiKey}` } : {}),
        },
        signal,
      }
      break
    }
    case 'custom': {
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (call.apiKey) {
        const headerName = call.customAuthHeader.trim() || 'Authorization'
        headers[headerName] = headerName.toLowerCase() === 'authorization' && !/^bearer\s+/iu.test(call.apiKey)
          ? `Bearer ${call.apiKey}`
          : call.apiKey
      }
      if (call.customMethod === 'GET') {
        const u = new URL(baseUrl)
        u.searchParams.set('q', call.query)
        u.searchParams.set('count', String(call.maxResults))
        url = u.toString()
        init = { method: 'GET', headers, signal }
      } else {
        headers['Content-Type'] = 'application/json'
        init = {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: call.query, q: call.query, count: call.maxResults, max_results: call.maxResults }),
          signal,
        }
      }
      break
    }
  }

  let res: Response
  try {
    res = await fetchFn(url, init)
  } catch (error) {
    throw new WebError(
      `第三方联网搜索请求失败：${error instanceof Error ? error.message : String(error)}`,
      'WEB_PROVIDER_FAILED',
      { cause: error },
    )
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new WebError(
      `第三方联网搜索 HTTP ${res.status}: ${body.slice(0, 180)}`,
      'WEB_PROVIDER_FAILED',
    )
  }
  let json: unknown
  try {
    json = await res.json()
  } catch (error) {
    throw new WebError('第三方联网搜索返回了无法解析的 JSON 响应。', 'WEB_PROVIDER_FAILED', { cause: error })
  }

  const parsed = extractGenericSources(json)
  const truncated = parsed.sources.length > call.maxResults
  const sources = truncated ? parsed.sources.slice(0, call.maxResults) : parsed.sources
  return {
    ...(parsed.content === undefined ? {} : { content: parsed.content }),
    sources,
    truncated,
  }
}

/**
 * Third-party web search configuration panel for Hoshiori:
 * supports Tavily, Bocha (博查), Brave, Serper, Exa, SearXNG, and custom JSON endpoints.
 */
import { useCallback, useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import clsx from 'clsx'
import css from '../channels/CommunicationChannels.module.css'
import { formatFriendlyErrorZh } from '../error-i18n.ts'

type ProviderKind = 'none' | 'tavily' | 'bocha' | 'brave' | 'serper' | 'exa' | 'searxng' | 'custom'

interface SearchPreset {
  readonly id: Exclude<ProviderKind, 'none'>
  readonly label: string
  readonly defaultBaseUrl: string
  readonly defaultApiKeyEnv: string
  readonly requiresApiKey: boolean
  readonly hint: string
}

interface SearchPublicConfig {
  readonly enabled: boolean
  readonly provider: ProviderKind
  readonly baseUrl: string
  readonly apiKeyEnv: string
  readonly hasApiKey: boolean
  readonly apiKeyHint: string
  readonly customMethod: 'POST' | 'GET'
  readonly customAuthHeader: string
  readonly maxResults: number
  readonly timeoutMs: number
}

export interface SearchStatus {
  readonly providerId: string
  readonly available: boolean
  readonly config: SearchPublicConfig
  readonly presets: readonly SearchPreset[]
}

interface SearchTestResult {
  readonly ok: boolean
  readonly provider: ProviderKind
  readonly latencyMs: number
  readonly resultCount: number
  readonly preview: string
  readonly error: string | null
}

interface Envelope<T> {
  readonly ok: boolean
  readonly data?: T
  readonly error?: { readonly code?: string; readonly message?: string }
}

export const WEB_SEARCH_API_BASE = '/api/hoshiori/web-search'

export function WebSearchSettingsPanel({ t, onSaved }: PropsLocale<'hoshiori'> & { onSaved?: () => void }) {
  const [enabled, setEnabled] = useState(true)
  const [status, setStatus] = useState<SearchStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [provider, setProvider] = useState<ProviderKind>('none')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [apiKeyEnv, setApiKeyEnv] = useState('')
  const [customMethod, setCustomMethod] = useState<'POST' | 'GET'>('POST')
  const [customAuthHeader, setCustomAuthHeader] = useState('Authorization')
  const [maxResults, setMaxResults] = useState('5')
  const [testQuery, setTestQuery] = useState('DeepSeek')

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null)

  const hydrate = useCallback((next: SearchStatus) => {
    setStatus(next)
    setEnabled(next.config.enabled !== false)
    setProvider(next.config.provider)
    setBaseUrl(next.config.baseUrl)
    setApiKeyEnv(next.config.apiKeyEnv)
    setCustomMethod(next.config.customMethod)
    setCustomAuthHeader(next.config.customAuthHeader || 'Authorization')
    setMaxResults(String(next.config.maxResults))
    setApiKey('')
  }, [])

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const resp = await fetch(`${WEB_SEARCH_API_BASE}/status`, { cache: 'no-store' })
      if (resp.status === 404) {
        setUnavailable(true)
        setLoading(false)
        return
      }
      const body = (await resp.json().catch(() => null)) as Envelope<SearchStatus> | null
      if (resp.ok && body?.ok && body.data) {
        hydrate(body.data)
        setUnavailable(false)
      } else {
        setLoadError(formatFriendlyErrorZh(body?.error?.message, `读取联网搜索配置失败（HTTP ${resp.status}）`))
      }
    } catch (error) {
      setLoadError(formatFriendlyErrorZh(error instanceof Error ? error.message : undefined, '读取联网搜索配置失败。'))
    } finally {
      setLoading(false)
    }
  }, [hydrate])

  useEffect(() => {
    void load()
  }, [load])

  const selectedPreset = status?.presets.find(p => p.id === provider)

  const handleSave = async (clearApiKey = false): Promise<void> => {
    const parsedMax = Number.parseInt(maxResults, 10)
    const clampedMax = Number.isInteger(parsedMax) ? Math.max(1, Math.min(20, parsedMax)) : 5
    setSaving(true)
    setFeedback(null)
    try {
      const payload: Record<string, unknown> = {
        provider,
        enabled,
        baseUrl: baseUrl.trim(),
        apiKeyEnv: apiKeyEnv.trim(),
        customMethod,
        customAuthHeader: customAuthHeader.trim() || 'Authorization',
        maxResults: clampedMax,
        ...(clearApiKey ? { clearApiKey: true } : {}),
        ...(!clearApiKey && apiKey.trim().length > 0 ? { apiKey: apiKey.trim() } : {}),
      }
      const resp = await fetch(`${WEB_SEARCH_API_BASE}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = (await resp.json().catch(() => null)) as Envelope<SearchStatus> | null
      if (resp.ok && body?.ok && body.data) {
        hydrate(body.data)
        onSaved?.()
        setFeedback({
          kind: 'success',
          message: clearApiKey
            ? '已清除已保存的 API Key。'
            : body.data.available
              ? '第三方联网搜索配置已保存并立即可用（可在「设置 → 插件 → Web 搜索」选择「第三方联网搜索 (Hoshiori)」或保持自动选择）。'
              : '配置已保存（当前尚未满足可用条件，请确认接口地址与 API Key）。',
        })
      } else {
        setFeedback({ kind: 'error', message: formatFriendlyErrorZh(body?.error?.message, '保存失败。') })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: formatFriendlyErrorZh(error instanceof Error ? error.message : undefined, '保存失败。') })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (): Promise<void> => {
    setTesting(true)
    setFeedback(null)
    try {
      const resp = await fetch(`${WEB_SEARCH_API_BASE}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: testQuery.trim() || 'DeepSeek' }),
      })
      const body = (await resp.json().catch(() => null)) as Envelope<SearchTestResult> | null
      if (resp.ok && body?.ok && body.data) {
        const r = body.data
        if (r.ok) {
          setFeedback({
            kind: 'success',
            message: `搜索连通正常（${r.resultCount} 条结果 · ${r.latencyMs} ms）· ${r.preview}`,
          })
        } else {
          setFeedback({
            kind: 'error',
            message: `搜索测试失败（${r.latencyMs} ms）：${formatFriendlyErrorZh(r.error)}`,
          })
        }
      } else {
        setFeedback({ kind: 'error', message: formatFriendlyErrorZh(body?.error?.message, '搜索测试失败。') })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: formatFriendlyErrorZh(error instanceof Error ? error.message : undefined, '搜索测试失败。') })
    } finally {
      setTesting(false)
    }
  }

  if (loading) return <p role="status">{t('space.loading')}</p>
  if (unavailable) return <p role="status">{t('space.moduleUnconfigured')}</p>
  if (!status) {
    return (
      <section className={css.card} aria-label="第三方联网搜索">
        <div className={css.cardHeader}>
          <div className={css.cardTitleGroup}>
            <h3 className={css.cardTitle}>第三方联网搜索（Web Search）</h3>
            <p className={css.cardDescription}>{loadError ?? '暂时无法获取联网搜索配置。'}</p>
          </div>
          <button type="button" className={css.buttonSecondary} onClick={() => { void load() }}>
            重试
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className={css.card} aria-label="第三方联网搜索">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>第三方联网搜索（Web Search API）</h3>
          <p className={css.cardDescription}>
            为非 DeepSeek 模型（如 Gemini / 中转站）提供原生 `web_search` 联网能力；支持 Tavily、博查、Brave、Serper、Exa、SearXNG 与自定义接口。
          </p>
        </div>
        <div className={css.badgeRow}>
          <span className={css.fieldHint}>{t('space.moduleEnable')}</span>
          <Switch
            label={t('space.moduleSwitchLabel', { title: t('space.webSearchSettings'), action: t('space.moduleEnable') })}
            checked={enabled}
            disabled={saving || testing}
            onChange={setEnabled}
          />
        </div>
        <span className={clsx(css.badge, status.available ? css.badgeSuccess : css.badgeIdle)}>
          <span className={css.badgeDot} />
          {status.available ? '已就绪' : '未启用'}
        </span>
      </div>

      {feedback && (
        <div
          className={clsx(
            css.banner,
            feedback.kind === 'success' ? css.bannerSuccess : feedback.kind === 'error' ? css.bannerError : css.bannerInfo,
          )}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.message}</span>
        </div>
      )}

      <div className={css.formGrid}>
        <label className={css.field}>
          <span className={css.fieldLabel}>搜索服务商</span>
          <select
            className={css.select}
            value={provider}
            onChange={(e) => {
              const next = e.target.value as ProviderKind
              setProvider(next)
              const preset = status.presets.find(p => p.id === next)
              setBaseUrl(preset?.defaultBaseUrl ?? '')
              setApiKeyEnv('')
              setFeedback(null)
            }}
          >
            <option value="none">不启用第三方联网搜索</option>
            {status.presets.map(p => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
          {selectedPreset && <span className={css.fieldHint}>{selectedPreset.hint}</span>}
        </label>

        {provider !== 'none' && (
          <label className={css.field}>
            <span className={css.fieldLabel}>单次返回条数上限（1–20）</span>
            <input
              className={css.input}
              type="number"
              min={1}
              max={20}
              value={maxResults}
              onChange={(e) => { setMaxResults(e.target.value) }}
            />
          </label>
        )}
      </div>

      {provider !== 'none' && (
        <div className={css.formGrid}>
          <label className={css.field}>
            <span className={css.fieldLabel}>接口地址（Base URL）</span>
            <input
              className={css.input}
              type="text"
              value={baseUrl}
              placeholder={selectedPreset?.defaultBaseUrl || 'https://your-search-api.example.com/search'}
              onChange={(e) => { setBaseUrl(e.target.value) }}
            />
            <span className={css.fieldHint}>留空则使用该服务商默认官方地址；修改地址会自动解绑旧端点密钥。</span>
          </label>

          <label className={css.field}>
            <span className={css.fieldLabel}>
              API Key{status.config.hasApiKey ? `（已保存：${status.config.apiKeyHint}）` : ''}
            </span>
            <input
              className={css.input}
              type="password"
              value={apiKey}
              placeholder={selectedPreset?.requiresApiKey ? '输入新的 API Key（独立密文保存）' : '可选（SearXNG / 免鉴权接口可留空）'}
              onChange={(e) => { setApiKey(e.target.value) }}
            />
            <span className={css.fieldHint}>
              也可留空并改用环境变量（默认：{selectedPreset?.defaultApiKeyEnv || '无'}）。
            </span>
          </label>

          <label className={css.field}>
            <span className={css.fieldLabel}>自定义环境变量名（可选）</span>
            <input
              className={css.input}
              type="text"
              value={apiKeyEnv}
              placeholder={selectedPreset?.defaultApiKeyEnv || '例如 MY_SEARCH_API_KEY'}
              onChange={(e) => { setApiKeyEnv(e.target.value) }}
            />
          </label>

          {provider === 'custom' && (
            <>
              <label className={css.field}>
                <span className={css.fieldLabel}>请求方法</span>
                <select
                  className={css.select}
                  value={customMethod}
                  onChange={(e) => { setCustomMethod(e.target.value === 'GET' ? 'GET' : 'POST') }}
                >
                  <option value="POST">POST（JSON body: query / q / count）</option>
                  <option value="GET">GET（Query params: ?q=...&amp;count=...）</option>
                </select>
              </label>
              <label className={css.field}>
                <span className={css.fieldLabel}>鉴权请求头</span>
                <input
                  className={css.input}
                  type="text"
                  value={customAuthHeader}
                  placeholder="Authorization 或 X-API-KEY"
                  onChange={(e) => { setCustomAuthHeader(e.target.value) }}
                />
              </label>
            </>
          )}
        </div>
      )}

      <div className={css.searchActions}>
        <div className={css.searchActionGroup}>
          <button
            type="button"
            className={css.buttonPrimary}
            disabled={saving || testing}
            onClick={() => { void handleSave(false) }}
          >
            {saving ? '保存中…' : '保存联网搜索配置'}
          </button>
          {status.config.hasApiKey && (
            <button
              type="button"
              className={css.buttonSecondary}
              disabled={saving || testing}
              onClick={() => { void handleSave(true) }}
            >
              清除已存密钥
            </button>
          )}
        </div>
        {provider !== 'none' && (
          <div className={css.searchActionGroup}>
            <input
              className={css.input}
              aria-label="测试关键词"
              type="text"
              value={testQuery}
              placeholder="测试关键词"
              onChange={(e) => { setTestQuery(e.target.value) }}
            />
            <button
              type="button"
              className={css.buttonSecondary}
              disabled={saving || testing || status.config.enabled === false}
              onClick={() => { void handleTest() }}
            >
              {testing ? '测试中…' : '一键测试搜索'}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

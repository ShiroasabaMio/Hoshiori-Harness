import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import channelCss from '../channels/CommunicationChannels.module.css'
import { formatFriendlyErrorZh } from '../error-i18n.ts'

export type EmbeddingProviderKind = 'none' | 'voyage' | 'openai' | 'gemini'

export interface XingyaoRagStatus {
  config: {
    lexicalEnabled: boolean
    embeddingProvider: EmbeddingProviderKind
    embeddingBaseUrl: string
    embeddingModel: string
    embeddingApiKeyEnv: string
    hasApiKey: boolean
    apiKeyHint: string
    vectorWeight: number
    lexicalWeight: number
  }
  stats: {
    totalMemories: number
    indexedCount: number
    vectorDim: number | null
    lastIndexedAt: number | null
  }
}

interface RagTestResult {
  ok: boolean
  provider: EmbeddingProviderKind
  model: string
  latencyMs: number
  dimensions: number | null
  error: string | null
}

const RAG_URL = '/api/hoshiori/xingyao/rag'

const PROVIDER_DEFAULTS: Record<Exclude<EmbeddingProviderKind, 'none'>, { baseUrl: string; model: string; env: string; label: string }> = {
  gemini: {
    label: 'Google Gemini Embedding（可复用现有 GOOGLEGEMINI_API_KEY）',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-embedding-001',
    env: 'GOOGLEGEMINI_API_KEY',
  },
  voyage: {
    label: 'Voyage AI（高质量中文/多语种向量）',
    baseUrl: 'https://api.voyageai.com/v1/embeddings',
    model: 'voyage-3.5-lite',
    env: 'VOYAGE_API_KEY',
  },
  openai: {
    label: 'OpenAI 兼容接口（硅基流动 BAAI/bge-m3 / Ollama / OpenAI）',
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'BAAI/bge-m3',
    env: 'OPENAI_API_KEY',
  },
}

/** Read or update the profile memory recall settings. */
export async function fetchRagJson<T>(init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(RAG_URL, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    })
    const body = await res.json() as { ok?: boolean; data?: T; error?: { message?: string } }
    if (body.ok === true && body.data !== undefined) return { ok: true, data: body.data }
    return { ok: false, message: formatFriendlyErrorZh(body.error?.message, `请求失败（HTTP ${res.status}）`) }
  } catch (err) {
    return { ok: false, message: formatFriendlyErrorZh(err instanceof Error ? err.message : undefined, '无法连接到记忆 RAG 服务。') }
  }
}

/**
 * Semantic Vector RAG & BM25 Hybrid Recall configuration panel embedded in MemorySettingsPanel.
 */
export function MemoryRagSection() {
  const [status, setStatus] = useState<XingyaoRagStatus | null>(null)
  const [lexicalEnabled, setLexicalEnabled] = useState(true)
  const [provider, setProvider] = useState<EmbeddingProviderKind>('none')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKeyEnv, setApiKeyEnv] = useState('')
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)

  const syncFromStatus = (data: XingyaoRagStatus): void => {
    setStatus(data)
    setLexicalEnabled(data.config.lexicalEnabled)
    setProvider(data.config.embeddingProvider)
    setBaseUrl(data.config.embeddingBaseUrl)
    setModel(data.config.embeddingModel)
    setApiKeyEnv(data.config.embeddingApiKeyEnv)
  }

  const load = useCallback(async () => {
    const res = await fetchRagJson<XingyaoRagStatus>({ method: 'GET' })
    if (res.ok) syncFromStatus(res.data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const handleProviderChange = (next: EmbeddingProviderKind): void => {
    setProvider(next)
    setApiKeyInput('')
    if (next === 'none') {
      setBaseUrl('')
      setModel('')
      setApiKeyEnv('')
      return
    }
    const preset = PROVIDER_DEFAULTS[next]
    setBaseUrl(preset.baseUrl)
    setModel(preset.model)
    setApiKeyEnv(preset.env)
  }

  const handleSave = async (): Promise<void> => {
    setBusy(true)
    setBanner(null)
    const res = await fetchRagJson<XingyaoRagStatus>({
      method: 'POST',
      body: JSON.stringify({
        action: 'save',
        config: {
          lexicalEnabled,
          embeddingProvider: provider,
          embeddingBaseUrl: baseUrl.trim(),
          embeddingModel: model.trim(),
          embeddingApiKeyEnv: apiKeyEnv.trim(),
          ...(apiKeyInput.trim().length > 0 ? { embeddingApiKey: apiKeyInput.trim() } : {}),
        },
      }),
    })
    setBusy(false)
    if (res.ok) {
      syncFromStatus(res.data)
      setApiKeyInput('')
      setBanner({ kind: 'success', message: '混合 RAG 与向量模型配置已保存并热生效。' })
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }

  const handleTest = async (): Promise<void> => {
    setBusy(true)
    setBanner(null)
    const res = await fetchRagJson<RagTestResult>({
      method: 'POST',
      body: JSON.stringify({ action: 'test' }),
    })
    setBusy(false)
    if (!res.ok) {
      setBanner({ kind: 'error', message: res.message })
      return
    }
    const r = res.data
    if (r.ok) {
      setBanner({
        kind: 'success',
        message: `向量接口连通正常（${r.provider} / ${r.model}）· 维度 ${r.dimensions ?? '—'} · 耗时 ${r.latencyMs} ms`,
      })
    } else {
      setBanner({ kind: 'error', message: `向量接口测试失败：${formatFriendlyErrorZh(r.error)}` })
    }
  }

  const handleReindex = async (): Promise<void> => {
    setBusy(true)
    setBanner(null)
    const res = await fetchRagJson<{ status: XingyaoRagStatus; summary: { indexed: number; skipped: number; failed: number } }>({
      method: 'POST',
      body: JSON.stringify({ action: 'reindex' }),
    })
    setBusy(false)
    if (res.ok) {
      syncFromStatus(res.data.status)
      const { indexed, skipped, failed } = res.data.summary
      setBanner({
        kind: failed > 0 ? 'error' : 'success',
        message: `向量索引重建完成：新增 ${indexed} 条，复用缓存 ${skipped} 条${failed > 0 ? `，失败 ${failed} 条` : ''}。`,
      })
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }

  const total = status?.stats.totalMemories ?? 0
  const indexed = status?.stats.indexedCount ?? 0
  const coveragePct = total > 0 ? Math.round((indexed / total) * 100) : 0

  return (
    <section className={channelCss.card} aria-label="语义向量 RAG 与混合召回">
      <div className={channelCss.cardHeader}>
        <div className={channelCss.cardTitleGroup}>
          <h3 className={channelCss.cardTitle}>语义向量 RAG 与混合召回</h3>
          <p className={channelCss.cardDescription}>
            默认启用零延迟本地中文 BM25 话题相关性召回；可选配置 Embedding 向量模型，实现「向量语义 + BM25 关键词 + 重要度」混合检索（未配置或断网自动无感降级到本地 BM25）。
          </p>
        </div>
        <div className={channelCss.badgeRow}>
          <span className={clsx(channelCss.badge, provider !== 'none' && status?.config.hasApiKey ? channelCss.badgeSuccess : channelCss.badgeInfo)}>
            <span className={channelCss.badgeDot} aria-hidden="true" />
            <span>
              {provider === 'none'
                ? '本地 BM25 模式'
                : status?.config.hasApiKey
                  ? `混合向量模式 · 已索引 ${indexed}/${total} (${coveragePct}%)`
                  : '向量模式（待配置 API Key）'}
            </span>
          </span>
        </div>
      </div>

      <div className={channelCss.toggleRow}>
        <div className={channelCss.toggleInfo}>
          <span className={channelCss.toggleTitle}>启用本地中文 BM25 话题相关性召回（0ms 兜底）</span>
          <span className={channelCss.toggleDesc}>未配置外部 Embedding 或网络异常时自动无感降级到本地关键词召回。</span>
        </div>
        <Switch
          checked={lexicalEnabled}
          disabled={busy}
          label="启用本地中文 BM25 话题相关性召回（0ms 兜底）"
          onChange={(checked) => { setLexicalEnabled(checked) }}
        />
      </div>

      <div className={channelCss.formGrid}>
        <label className={channelCss.field} htmlFor="rag-provider">
          <span className={channelCss.label}>向量模型服务（Embedding Provider）</span>
          <select
            id="rag-provider"
            className={channelCss.select}
            disabled={busy}
            value={provider}
            onChange={(e) => { handleProviderChange(e.target.value as EmbeddingProviderKind) }}
          >
            <option value="none">不启用外部向量（仅本地 BM25）</option>
            <option value="gemini">{PROVIDER_DEFAULTS.gemini.label}</option>
            <option value="voyage">{PROVIDER_DEFAULTS.voyage.label}</option>
            <option value="openai">{PROVIDER_DEFAULTS.openai.label}</option>
          </select>
        </label>

        {provider !== 'none' && (
          <>
            <label className={channelCss.field} htmlFor="rag-model">
              <span className={channelCss.label}>向量模型名称</span>
              <input
                id="rag-model"
                className={channelCss.input}
                disabled={busy}
                value={model}
                placeholder={PROVIDER_DEFAULTS[provider].model}
                onChange={(e) => { setModel(e.target.value) }}
              />
            </label>

            <label className={channelCss.field} htmlFor="rag-base-url">
              <span className={channelCss.label}>接口地址（Base URL）</span>
              <input
                id="rag-base-url"
                className={channelCss.input}
                disabled={busy}
                value={baseUrl}
                placeholder={PROVIDER_DEFAULTS[provider].baseUrl}
                onChange={(e) => { setBaseUrl(e.target.value) }}
              />
            </label>

            <label className={channelCss.field} htmlFor="rag-key-env">
              <span className={channelCss.label}>环境变量名（推荐，不落明文）</span>
              <input
                id="rag-key-env"
                className={channelCss.input}
                disabled={busy}
                value={apiKeyEnv}
                placeholder={PROVIDER_DEFAULTS[provider].env}
                onChange={(e) => { setApiKeyEnv(e.target.value) }}
              />
              {status !== null && (
                <span className={channelCss.fieldHint}>当前密钥状态：{status.config.apiKeyHint}</span>
              )}
            </label>

            <label className={channelCss.field} htmlFor="rag-api-key">
              <span className={channelCss.label}>直接填写 API Key（可选，留空沿用环境变量或已存密钥）</span>
              <input
                id="rag-api-key"
                type="password"
                className={channelCss.input}
                disabled={busy}
                value={apiKeyInput}
                placeholder="仅需覆盖时填写，保存后不会回显明文"
                onChange={(e) => { setApiKeyInput(e.target.value) }}
              />
            </label>
          </>
        )}
      </div>

      {banner !== null && (
        <div className={clsx(channelCss.banner, banner.kind === 'success' ? channelCss.bannerSuccess : channelCss.bannerError)} role="status">
          <span>{banner.message}</span>
        </div>
      )}

      <div className={channelCss.saveBar}>
        <span className={channelCss.saveStatusText}>
          {status?.stats.vectorDim !== null && status?.stats.vectorDim !== undefined
            ? `向量维度：${status.stats.vectorDim} · 缓存文件：~/.hoshiori/storages/xingyao_memory_vectors.json`
            : '保存后点击「测试向量接口」可验证连通性，再点「重建全量索引」为现有记忆生成向量。'}
        </span>
        <div className={channelCss.saveActions}>
          {provider !== 'none' && (
            <>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                disabled={busy}
                onClick={() => { void handleTest() }}
              >
                测试向量接口
              </button>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                disabled={busy}
                onClick={() => { void handleReindex() }}
              >
                重建全量索引
              </button>
            </>
          )}
          <button
            type="button"
            className={channelCss.buttonPrimary}
            disabled={busy}
            onClick={() => { void handleSave() }}
          >
            {busy ? '处理中…' : '保存 RAG 配置'}
          </button>
        </div>
      </div>
    </section>
  )
}

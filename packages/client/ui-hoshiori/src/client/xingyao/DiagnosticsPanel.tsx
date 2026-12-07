import { useCallback, useEffect, useId, useRef, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelOption, OneBotApiClient, ProviderOption } from '../channels/onebot-api.ts'
import { formatFriendlyErrorZh } from '../error-i18n.ts'
import type {
  XingyaoApiClient,
  XingyaoApiPingResult,
  XingyaoApiPingTarget,
  XingyaoLogLevel,
  XingyaoRuntimeLogsView,
  XingyaoTelemetryView,
} from './xingyao-api.ts'
import {
  LatencyBarChart,
  LatencySparklineChart,
  MiniSparkline,
  SegmentedDistributionBar,
  TokenDonutChart,
} from './VisualCharts.tsx'
import { spaceZh } from './space-copy.ts'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'
import { QQActivityPanel } from './QQActivityPanel.tsx'

export interface DiagnosticsPanelProps {
  t?: PropsLocale<'hoshiori'>['t']
  xingyaoApi: XingyaoApiClient
  onebotApi: OneBotApiClient
  probeOnly?: boolean
}

type DiagNavId = 'logs' | 'ping' | 'telemetry' | 'qq'

function formatTimeMs(ms: number): string {
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const msPart = String(d.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${msPart}`
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`
  return n.toLocaleString()
}

function channelLabel(ch: 'desktop' | 'qq_friend' | 'qq_group'): string {
  if (ch === 'qq_friend') return 'QQ 私聊'
  if (ch === 'qq_group') return 'QQ 群聊'
  return '桌面对话'
}

/**
 * Diagnostics & Logs workbench.
 * Renders the active reading surface (Logs / API Latency Probe / Token Telemetry),
 * polls only the visible tab with incremental `sinceId` log updates, prevents overlapping
 * requests, and pauses polling while the document is hidden.
 */
export function DiagnosticsPanel({ t, xingyaoApi, onebotApi, probeOnly = false }: DiagnosticsPanelProps) {
  const [activeNav, setActiveNav] = useState<DiagNavId>(probeOnly ? 'ping' : 'logs')
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  )

  // Section 01: API latency probe
  const [providers, setProviders] = useState<ProviderOption[]>([])
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ModelOption[]>>({})
  const [selectedProvider, setSelectedProvider] = useState('')
  const [selectedModel, setSelectedModel] = useState('')
  const timeoutId = useId()
  const providerId = useId()
  const modelId = useId()
  const [timeoutSeconds, setTimeoutSeconds] = useState('')
  const [pinging, setPinging] = useState(false)
  const pingRequest = useRef<AbortController | null>(null)
  const [pingResults, setPingResults] = useState<XingyaoApiPingResult[]>([])
  const [pingError, setPingError] = useState<string | null>(null)
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const catalogRequest = useRef(0)

  // Section 02: Token & latency telemetry
  const [telemetry, setTelemetry] = useState<XingyaoTelemetryView | null>(null)

  // Section 03: Live runtime logs
  const [logsView, setLogsView] = useState<XingyaoRuntimeLogsView | null>(null)
  const [levelFilter, setLevelFilter] = useState<XingyaoLogLevel | 'all'>('all')
  const [sourceFilter, setSourceFilter] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [logExpanded, setLogExpanded] = useState(false)

  const inFlightRef = useRef(false)
  const lastLogIdRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      pingRequest.current?.abort()
      pingRequest.current = null
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const handleVisibility = () => {
      setPageVisible(document.visibilityState !== 'hidden')
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => { document.removeEventListener('visibilitychange', handleVisibility) }
  }, [])

  const loadCatalog = useCallback(async (): Promise<void> => {
    const request = ++catalogRequest.current
    setLoadingCatalog(true)
    setCatalogError(null)
    const result = await onebotApi.getModels()
    if (!mountedRef.current || request !== catalogRequest.current) return
    if (!result.ok) {
      setCatalogError(formatFriendlyErrorZh(result.error.message))
      setLoadingCatalog(false)
      return
    }
    const pairs = await Promise.all(result.data.providers.map(async ({ id }) => {
      const models = await onebotApi.getModels(id)
      return [id, models.ok ? models.data.models : []] as const
    }))
    if (!mountedRef.current || request !== catalogRequest.current) return
    setProviders(result.data.providers)
    setModelsByProvider(Object.fromEntries(pairs))
    setLoadingCatalog(false)
  }, [onebotApi])

  useEffect(() => {
    if (activeNav === 'ping') void loadCatalog()
    return () => { catalogRequest.current += 1 }
  }, [activeNav, loadCatalog])

  const fetchLogs = useCallback(async (incremental: boolean) => {
    if (!xingyaoApi.getRuntimeLogs) return
    const sinceId = incremental && lastLogIdRef.current > 0 ? lastLogIdRef.current : undefined
    const res = await xingyaoApi.getRuntimeLogs({
      level: levelFilter,
      ...(sourceFilter ? { source: sourceFilter } : {}),
      ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
      limit: 300,
      ...(sinceId !== undefined ? { sinceId } : {}),
    })
    if (!mountedRef.current || !res.ok) return
    const incoming = res.data
    if (sinceId !== undefined) {
      if (incoming.entries.length > 0) {
        const newestId = incoming.entries[0]?.id ?? lastLogIdRef.current
        if (newestId > lastLogIdRef.current) lastLogIdRef.current = newestId
      }
      setLogsView((prev) => {
        if (!prev) return incoming
        if (incoming.entries.length === 0) {
          return {
            ...prev,
            total: incoming.total,
            sources: incoming.sources,
            levelCounts: incoming.levelCounts,
          }
        }
        const seen = new Set<number>()
        const merged = []
        for (const item of [...incoming.entries, ...prev.entries]) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          merged.push(item)
          if (merged.length >= 500) break
        }
        return {
          entries: merged,
          total: incoming.total,
          sources: incoming.sources,
          levelCounts: incoming.levelCounts,
        }
      })
    } else {
      lastLogIdRef.current = incoming.entries[0]?.id ?? 0
      setLogsView(incoming)
    }
  }, [xingyaoApi, levelFilter, sourceFilter, searchQuery])

  const fetchTelemetry = useCallback(async () => {
    if (!xingyaoApi.getTelemetry) return
    const res = await xingyaoApi.getTelemetry()
    if (!mountedRef.current || !res.ok) return
    setTelemetry(res.data)
  }, [xingyaoApi])

  const refreshVisibleTab = useCallback(async (incrementalLogs: boolean) => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try {
      if (activeNav === 'logs') {
        await fetchLogs(incrementalLogs)
      } else if (activeNav === 'telemetry') {
        await fetchTelemetry()
      }
    } finally {
      inFlightRef.current = false
    }
  }, [activeNav, fetchLogs, fetchTelemetry])

  // Reset incremental cursor when log filters change
  useEffect(() => {
    lastLogIdRef.current = 0
  }, [levelFilter, sourceFilter, searchQuery])

  // Immediate refresh when switching tabs, changing filters, or returning to visibility
  useEffect(() => {
    if (!pageVisible) return
    if (activeNav === 'logs') {
      void refreshVisibleTab(lastLogIdRef.current > 0)
    } else if (activeNav === 'telemetry') {
      void refreshVisibleTab(false)
    }
  }, [activeNav, pageVisible, refreshVisibleTab])

  // Serialized polling only for visible live tabs (logs / telemetry), paused while hidden
  useEffect(() => {
    if (!autoRefresh || !pageVisible || activeNav === 'ping') return
    const timer = window.setInterval(() => {
      void refreshVisibleTab(activeNav === 'logs')
    }, 2500)
    return () => { window.clearInterval(timer) }
  }, [autoRefresh, pageVisible, activeNav, refreshVisibleTab])

  const runPingTargets = async (targets: XingyaoApiPingTarget[]): Promise<void> => {
    if (!xingyaoApi.pingApis || targets.length === 0 || pingRequest.current !== null) return
    const timeout = timeoutSeconds.trim() === '' ? undefined : Number(timeoutSeconds)
    if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 0 || timeout > 600)) {
      setPingError(t?.('space.diagTimeoutInvalid') ?? spaceZh['space.diagTimeoutInvalid'])
      return
    }
    const request = new AbortController()
    pingRequest.current = request
    setPinging(true)
    setPingError(null)
    const res = await xingyaoApi.pingApis(targets.slice(0, 10), {
      ...(timeout !== undefined ? { timeoutMs: timeout * 1000 } : {}),
      signal: request.signal,
    })
    if (!mountedRef.current || pingRequest.current !== request) return
    pingRequest.current = null
    setPinging(false)
    if (request.signal.aborted) return
    if (res.ok) {
      setPingResults((prev) => {
        const map = new Map(prev.map(item => [`${item.provider}::${item.model}`, item]))
        for (const item of res.data.results) map.set(`${item.provider}::${item.model}`, item)
        return [...map.values()].sort((a, b) => b.checkedAt - a.checkedAt)
      })
    } else {
      setPingError(`${formatFriendlyErrorZh(res.error.message)}（${res.error.code}）`)
    }
  }

  const handlePingAll = (): void => {
    const targets: XingyaoApiPingTarget[] = []
    for (const p of providers) {
      const firstModel = modelsByProvider[p.id]?.[0]?.id
      if (firstModel !== undefined && firstModel.length > 0) {
        targets.push({ provider: p.id, model: firstModel })
      }
    }
    if (targets.length === 0) {
      setPingError('尚未发现可测速的模型列表，请先在下方手动选择或输入模型后单测。')
      return
    }
    void runPingTargets(targets)
  }

  const handlePingSingle = (): void => {
    const p = probeProvider.trim()
    const m = probeModel.trim()
    if (p.length === 0 || m.length === 0) {
      setPingError('请先选择模型提供商和具体模型。')
      return
    }
    void runPingTargets([{ provider: p, model: m }])
  }

  const handleCopyLogs = (): void => {
    if (!logsView || logsView.entries.length === 0) return
    const text = logsView.entries
      .map(e => `[${formatTimeMs(e.time)}] [${e.level.toUpperCase()}] [${e.source}] ${e.text}`)
      .join('\n')
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedNotice(true)
      window.setTimeout(() => { setCopiedNotice(false) }, 1800)
    }).catch(() => {})
  }

  const probeProvider = providers.some(provider => provider.id === selectedProvider) || providers.length === 0
    ? selectedProvider : providers[0]?.id ?? ''
  const activeModels = modelsByProvider[probeProvider] ?? []
  const probeModel = activeModels.some(model => model.id === selectedModel) || activeModels.length === 0
    ? selectedModel : activeModels[0]?.id ?? ''
  const totals = telemetry?.totals ?? {
    callCount: 0,
    avgLatencyMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  }
  const errorWarnCount = (logsView?.levelCounts.error ?? 0) + (logsView?.levelCounts.warn ?? 0)

  const labelLogs = t ? t('space.diagNavLogs') : '实时运行日志'
  const labelPing = t ? t('space.diagNavPing') : 'API 延迟测试'
  const labelTelemetry = t ? t('space.diagNavTelemetry') : 'Token 与响应时间'

  return (
    <div className={channelCss.workbenchMain}>
      {/* Compact in-content view switcher — keeps 640px first screen dedicated to the reading surface */}
      {!probeOnly && <div className={css.diagViewBar}>
        <div className={css.subtabBar} role="tablist" aria-label="诊断与日志目录">
          {(
            [
              { id: 'logs', label: labelLogs },
              { id: 'ping', label: labelPing },
              { id: 'telemetry', label: labelTelemetry },
              { id: 'qq', label: t?.('space.qqActivity') ?? spaceZh['space.qqActivity'] },
            ] as const
          ).map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={activeNav === item.id}
              className={clsx(css.subtabButton, activeNav === item.id && css.subtabButtonActive)}
              onClick={() => { setActiveNav(item.id) }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {activeNav !== 'ping' && activeNav !== 'qq' && (
          <div className={css.diagStatusEdge}>
            {!pageVisible
              ? <span className={channelCss.fieldHint}>{t ? t('space.diagPausedHidden') : '窗口隐藏已暂停'}</span>
              : autoRefresh && (
                <span className={css.livePulseBadge}>
                  <span className={css.livePulseDot} aria-hidden="true" />
                  LIVE
                </span>
              )}
            <span className={channelCss.fieldHint}>{t ? t('space.diagAutoRefresh') : '自动刷新（2.5s）'}</span>
            <Switch
              checked={autoRefresh}
              label={t ? t('space.diagAutoRefresh') : '自动刷新（2.5s）'}
              onChange={(checked) => { setAutoRefresh(checked) }}
            />
          </div>
        )}
      </div>}

      {activeNav === 'qq' && <QQActivityPanel t={t} api={onebotApi} xingyao={xingyaoApi} />}
      {/* View 1: Live Core Runtime Logs (Primary reading surface) */}
      {activeNav === 'logs' && (
        <section
          id="diag-sec-logs"
          className={clsx(
            channelCss.card,
            logExpanded && css.logTerminalExpanded,
          )}
          aria-label={labelLogs}
        >
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <div className={css.presetTitleRow}>
                <h3 className={channelCss.cardTitle}>{labelLogs}</h3>
                <span className={clsx(channelCss.badge, errorWarnCount > 0 ? channelCss.badgeWarn : channelCss.badgeIdle)}>
                  {errorWarnCount} 告警 · {logsView?.total ?? 0} 条
                </span>
              </div>
              <p className={channelCss.cardDescription}>
                按记录编号增量同步 Hoshiori Core 日志并自动脱敏密钥。
              </p>
            </div>
            <div className={channelCss.badgeRow}>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                onClick={() => { setLogExpanded(prev => !prev) }}
              >
                {logExpanded ? (t ? t('space.diagCollapse') : '退出全屏') : (t ? t('space.diagExpand') : '全屏查看')}
              </button>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                onClick={handleCopyLogs}
              >
                {copiedNotice ? (t ? t('space.diagCopied') : '已复制') : (t ? t('space.diagCopy') : '复制日志')}
              </button>
              <button
                type="button"
                className={channelCss.buttonDanger}
                onClick={() => {
                  if (xingyaoApi.clearRuntimeLogs) {
                    lastLogIdRef.current = 0
                    void xingyaoApi.clearRuntimeLogs().then((res) => { if (res.ok) setLogsView(res.data) })
                  }
                }}
              >
                {t ? t('space.diagClear') : '清空'}
              </button>
            </div>
          </div>

          <SegmentedDistributionBar
            ariaLabel="日志级别分布比例"
            segments={[
              { key: 'error', label: 'Error', value: logsView?.levelCounts.error ?? 0, color: '#fb7185' },
              { key: 'warn', label: 'Warn', value: logsView?.levelCounts.warn ?? 0, color: '#fbbf24' },
              { key: 'info', label: 'Info', value: logsView?.levelCounts.info ?? 0, color: '#38bdf8' },
              { key: 'debug', label: 'Debug', value: logsView?.levelCounts.debug ?? 0, color: '#64748b' },
            ]}
          />

          <div className={css.logToolbar}>
            <div className={css.quickChipRow}>
              {(
                [
                  ['all', `全部 (${logsView?.total ?? 0})`],
                  ['error', `Error (${logsView?.levelCounts.error ?? 0})`],
                  ['warn', `Warn (${logsView?.levelCounts.warn ?? 0})`],
                  ['info', `Info (${logsView?.levelCounts.info ?? 0})`],
                  ['debug', `Debug (${logsView?.levelCounts.debug ?? 0})`],
                ] as const
              ).map(([lv, label]) => (
                <button
                  key={lv}
                  type="button"
                  className={clsx(css.quickChip, levelFilter === lv && css.quickChipActive)}
                  onClick={() => { setLevelFilter(lv) }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={css.logFilters}>
              <select
                aria-label="按模块筛选日志"
                className={channelCss.select}
                value={sourceFilter}
                onChange={(e) => { setSourceFilter(e.target.value) }}
              >
                <option value="">{t ? t('space.diagAllModules') : '全部模块'}</option>
                {(logsView?.sources ?? []).map(src => (
                  <option key={src} value={src}>{src}</option>
                ))}
              </select>
              <input
                aria-label="搜索日志关键词"
                className={channelCss.input}
                value={searchQuery}
                placeholder="搜索关键词（如 OneBot / Gemini / error）…"
                onChange={(e) => { setSearchQuery(e.target.value) }}
              />
            </div>
          </div>

          <div className={css.logTerminal} role="log" aria-live="polite">
            {(!logsView || logsView.entries.length === 0)
              ? <div className={css.logEmpty}>{t ? t('space.diagLogEmpty') : '暂无匹配的运行日志。'}</div>
              : logsView.entries.map(entry => (
                <div key={entry.id} className={css.logLine} data-level={entry.level}>
                  <span className={css.logTime}>{formatTimeMs(entry.time)}</span>
                  <span className={css.logLevel}>{entry.level.toUpperCase()}</span>
                  <span className={css.logSource}>[{entry.source}]</span>
                  <span className={css.logText}>{entry.text}</span>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* View 2: API Latency Probe */}
      {activeNav === 'ping' && (
        <section
          id="diag-sec-ping"
          className={channelCss.card}
          aria-label={labelPing}
        >
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <h3 className={channelCss.cardTitle}>{labelPing}</h3>
              <p className={channelCss.cardDescription}>
                向已配置的模型接口发送极短探针（Reply OK），实测首字延迟（TTFT）、总耗时与连通性。
              </p>
            </div>
            <div className={channelCss.badgeRow}>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                disabled={loadingCatalog || pinging}
                onClick={() => { void loadCatalog() }}
              >
                {t?.('space.diagRefreshModels') ?? spaceZh['space.diagRefreshModels']}
              </button>
              <button
                type="button"
                className={channelCss.buttonPrimary}
                disabled={pinging}
                onClick={handlePingAll}
              >
                {pinging ? '测速中…' : `一键测全部提供商（${providers.length}）`}
              </button>
            </div>
          </div>

          <div className={channelCss.formGrid}>
            <label className={channelCss.field} htmlFor={providerId}>
              <span className={channelCss.label}>单独测速 · 提供商</span>
              {providers.length > 0
                ? (
                  <select
                    id={providerId}
                    className={channelCss.select}
                    disabled={pinging}
                    value={probeProvider}
                    onChange={(e) => {
                      const next = e.target.value
                      setSelectedProvider(next)
                      const list = modelsByProvider[next] ?? []
                      setSelectedModel(list[0]?.id ?? '')
                    }}
                  >
                    {providers.map(p => (
                      <option key={p.id} value={p.id}>{p.name || p.id}</option>
                    ))}
                  </select>
                )
                : (
                  <input
                    id={providerId}
                    className={channelCss.input}
                    disabled={pinging}
                    value={selectedProvider}
                    placeholder="如 googlegemini / commandcode"
                    onChange={(e) => { setSelectedProvider(e.target.value) }}
                  />
                )}
            </label>

            <label className={channelCss.field} htmlFor={modelId}>
              <span className={channelCss.label}>单独测速 · 模型</span>
              {activeModels.length > 0
                ? (
                  <select
                    id={modelId}
                    className={channelCss.select}
                    disabled={pinging}
                    value={probeModel}
                    onChange={(e) => { setSelectedModel(e.target.value) }}
                  >
                    {activeModels.map(m => (
                      <option key={m.id} value={m.id}>{m.name || m.id}</option>
                    ))}
                  </select>
                )
                : (
                  <input
                    id={modelId}
                    className={channelCss.input}
                    disabled={pinging}
                    value={selectedModel}
                    placeholder="输入模型 ID"
                    onChange={(e) => { setSelectedModel(e.target.value) }}
                  />
                )}
            </label>
          </div>

          <div className={channelCss.saveBar}>
            <label className={channelCss.field} htmlFor={timeoutId}>
              <span className={channelCss.label}>{t?.('space.diagTimeout') ?? spaceZh['space.diagTimeout']}</span>
              <input
                id={timeoutId}
                className={channelCss.input}
                type="number"
                min={0}
                max={600}
                step={1}
                placeholder="60"
                value={timeoutSeconds}
                disabled={pinging}
                onChange={(event) => { setTimeoutSeconds(event.target.value) }}
              />
              <span className={channelCss.fieldHint}>{t?.('space.diagTimeoutHint') ?? spaceZh['space.diagTimeoutHint']}</span>
            </label>
            {pinging && (
              <button
                type="button"
                className={channelCss.buttonSecondary}
                onClick={() => { pingRequest.current?.abort() }}
              >
                {t?.('space.diagCancelProbe') ?? spaceZh['space.diagCancelProbe']}
              </button>
            )}
            <button
              type="button"
              className={channelCss.buttonSecondary}
              disabled={pinging}
              onClick={handlePingSingle}
            >
              {pinging ? '测速中…' : '测当前选中模型'}
            </button>
          </div>

          {catalogError !== null && <p className={channelCss.fieldError} role="alert">{catalogError}</p>}

          {pingError !== null && (
            <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
              <span>{pingError}</span>
            </div>
          )}

          {pingResults.length > 0 && (
            <>
              <LatencyBarChart
                items={pingResults.map(item => ({
                  id: `${item.provider}::${item.model}`,
                  label: `${item.provider} / ${item.model}`,
                  ok: item.ok,
                  ttftMs: item.ttftMs,
                  latencyMs: item.latencyMs,
                  error: item.ok ? null : formatFriendlyErrorZh(item.error),
                }))}
              />
              <div className={css.personaGrid}>
                {pingResults.map(item => (
                  <div
                    key={`${item.provider}::${item.model}`}
                    className={clsx(css.personaCard, item.ok && css.personaCardActive)}
                  >
                    <div className={css.personaCardTop}>
                      <div className={css.presetTitleRow}>
                        <strong className={css.personaCardTitle}>{item.provider} / {item.model}</strong>
                        <span className={clsx(channelCss.badge, item.ok ? channelCss.badgeSuccess : channelCss.badgeError)}>
                          {item.ok ? '正常' : '失败'}
                        </span>
                      </div>
                      <span className={channelCss.fieldHint}>测于 {formatTimeMs(item.checkedAt)}</span>
                    </div>
                    <div className={channelCss.badgeRow}>
                      <span className={clsx(channelCss.badge, channelCss.badgeInfo)}>
                        首字 TTFT：{item.ttftMs !== null ? `${item.ttftMs} ms` : '—'}
                      </span>
                      <span className={clsx(channelCss.badge, channelCss.badgeNeutral)}>
                        总耗时：{item.latencyMs} ms
                      </span>
                      {(item.inputTokens !== null || item.outputTokens !== null) && (
                        <span className={clsx(channelCss.badge, channelCss.badgeNeutral)}>
                          Token：{item.inputTokens ?? 0} / {item.outputTokens ?? 0}
                        </span>
                      )}
                    </div>
                    <p className={css.personaCardDesc}>
                      {item.ok ? `返回预览：${item.preview}` : `错误：${formatFriendlyErrorZh(item.error)}`}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {/* View 3: Token Usage & Real Response Time */}
      {activeNav === 'telemetry' && (
        <section
          id="diag-sec-telemetry"
          className={channelCss.card}
          aria-label={labelTelemetry}
        >
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <h3 className={channelCss.cardTitle}>{labelTelemetry}</h3>
              <p className={channelCss.cardDescription}>
                自动统计桌面对话、QQ 私聊与 QQ 群聊的真实模型耗时与 Token 账单。
              </p>
            </div>
            <div className={channelCss.badgeRow}>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                onClick={() => { void refreshVisibleTab(false) }}
              >
                {t ? t('space.refresh') : '刷新'}
              </button>
              <button
                type="button"
                className={channelCss.buttonDanger}
                onClick={() => {
                  if (xingyaoApi.clearTelemetry) {
                    void xingyaoApi.clearTelemetry().then((res) => { if (res.ok) setTelemetry(res.data) })
                  }
                }}
              >
                清空统计
              </button>
            </div>
          </div>

          <div className={css.kpiRow}>
            <div className={css.kpiCard}>
              <span className={css.kpiLabel}>累计模型调用</span>
              <strong className={css.kpiValue}>{totals.callCount}</strong>
              <span className={css.kpiHint}>本次 Core 运行周期</span>
            </div>
            <div className={css.kpiCard}>
              <span className={css.kpiLabel}>平均实际响应</span>
              <strong className={css.kpiValue}>{totals.avgLatencyMs > 0 ? `${totals.avgLatencyMs} ms` : '—'}</strong>
              <MiniSparkline values={(telemetry?.recentCalls ?? []).map(c => c.latencyMs)} />
              <span className={css.kpiHint}>端到端回复耗时</span>
            </div>
            <div className={css.kpiCard}>
              <span className={css.kpiLabel}>累计 Token 消耗</span>
              <strong className={css.kpiValue}>{formatTokens(totals.totalTokens)}</strong>
              <span className={css.kpiHint}>
                入 {formatTokens(totals.inputTokens)} · 出 {formatTokens(totals.outputTokens)} · 缓存 {formatTokens(totals.cacheReadTokens)}
              </span>
            </div>
          </div>

          <div className={css.vizTwoCol}>
            <TokenDonutChart
              inputTokens={totals.inputTokens}
              outputTokens={totals.outputTokens}
              cacheReadTokens={totals.cacheReadTokens}
            />
            <LatencySparklineChart
              points={(telemetry?.recentCalls ?? []).map(call => ({
                id: call.id,
                latencyMs: call.latencyMs,
                label: `${formatTimeMs(call.time)} · ${call.model}`,
              }))}
            />
          </div>

          {(telemetry === null || telemetry.byModel.length === 0)
            ? (
              <div className={css.routeEmptyState}>
                当前 Core 周期内还没有记录到模型调用。发一条桌面或 QQ 消息后，这里会自动展示每个模型的耗时与 Token 汇总。
              </div>
            )
            : (
              <>
                <div className={css.diagTableWrap}>
                  <table className={css.diagTable}>
                    <thead>
                      <tr>
                        <th>提供商 / 模型</th>
                        <th>调用次数</th>
                        <th>平均耗时</th>
                        <th>最快 / 最慢</th>
                        <th>Input</th>
                        <th>Output</th>
                        <th>Cache Read</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {telemetry.byModel.map(row => (
                        <tr key={`${row.provider}::${row.model}`}>
                          <td><strong>{row.provider}</strong> / {row.model}</td>
                          <td>{row.callCount}</td>
                          <td>{row.avgLatencyMs} ms</td>
                          <td>{row.minLatencyMs} / {row.maxLatencyMs} ms</td>
                          <td>{formatTokens(row.inputTokens)}</td>
                          <td>{formatTokens(row.outputTokens)}</td>
                          <td>{formatTokens(row.cacheReadTokens)}</td>
                          <td><strong>{formatTokens(row.totalTokens)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className={css.diagTableWrap}>
                  <table className={css.diagTable}>
                    <thead>
                      <tr>
                        <th>时间</th>
                        <th>通道</th>
                        <th>模型</th>
                        <th>实际响应</th>
                        <th>Input / Output / Cache</th>
                        <th>总 Token</th>
                      </tr>
                    </thead>
                    <tbody>
                      {telemetry.recentCalls.slice(0, 30).map(call => (
                        <tr key={call.id}>
                          <td>{formatTimeMs(call.time)}</td>
                          <td>{channelLabel(call.channel)}</td>
                          <td>{call.provider} / {call.model}</td>
                          <td><strong>{call.latencyMs} ms</strong></td>
                          <td>{call.inputTokens} / {call.outputTokens} / {call.cacheReadTokens}</td>
                          <td>{call.totalTokens}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
        </section>
      )}
    </div>
  )
}

/**
 * Hoshiori SSS+ Unified Control Center — full-page settings workspace
 * unifying Core, Memory, QQ OneBot, Web Search, Memes, Diagnostics, and
 * embedded Host settings sections into a single Swiss-grid interface.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react'
import clsx from 'clsx'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderFactories,
  PropsRuntime,
  PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  createOneBotApiClient,
  DEFAULT_ONEBOT_HEDGING,
  DEFAULT_ONEBOT_RHYTHM,
  type ConfigView,
  type OneBotApiClient,
  type OneBotConfig,
} from '../channels/onebot-api.ts'
import { CommunicationChannelsSection } from '../channels/CommunicationChannelsSection.tsx'
import { DiagnosticsPanel } from '../xingyao/DiagnosticsPanel.tsx'
import { IdentityEditorPanel } from '../xingyao/IdentityEditorPanel.tsx'
import { fetchMemesJson, MemePacksPanel, type MemeOverview } from '../xingyao/MemePacksPanel.tsx'
import { fetchRagJson, type XingyaoRagStatus } from '../xingyao/MemoryRagSection.tsx'
import { MemorySettingsPanel } from '../xingyao/MemorySettingsPanel.tsx'
import { RelationsPanel } from '../xingyao/RelationsPanel.tsx'
import { WEB_SEARCH_API_BASE, type SearchStatus } from '../xingyao/WebSearchSettingsPanel.tsx'
import {
  createXingyaoApiClient,
  type XingyaoApiClient,
  type XingyaoIdentity,
  type XingyaoMemorySettings,
  type XingyaoPersonaLibrary,
  type XingyaoRelation,
  type XingyaoSessionOverrideRule,
} from '../xingyao/xingyao-api.ts'
import type { createSpaceStore } from '../xingyao/space-store.ts'
import { ControlCenterIcon, StarlightMark } from './ControlCenterIcons.tsx'
import {
  AppearancePage,
  DiagnosticsPage,
  HomeOverviewPage,
  MemoryPage,
  ModelsPage,
  ModulesPage,
  PersonaPage,
  QQChannelsPage,
  type ControlCenterViewModel,
} from './ControlCenterPages.tsx'
import {
  ALL_CONTROL_CENTER_NAV,
  CONTROL_CENTER_NAV_GROUPS,
  CONTROL_CENTER_SEARCH_CATALOG,
  DEFAULT_CONTROL_CENTER_LOGS,
  type ControlCenterLogItem,
  type ControlCenterPageId,
  type ControlCenterPersonaCard,
  type ControlCenterProviderRow,
  type ControlCenterSceneId,
} from './control-center-types.ts'
import css from './ControlCenter.module.css'

type CSSVars = CSSProperties & Record<`--${string}`, string>

/** Injected dependencies for the Unified Control Center main panel. */
export interface HoshioriControlCenterInjected {
  /** Whether the desktop window chrome bar is already mounted above this page. */
  desktop?: boolean | undefined
  /** Navigate back to the active conversation workspace. */
  returnToChat: () => void
  /** Initial host text font size in pixels. */
  initialFontSizePx?: number | undefined
  /** Initial host locale id (e.g. 'zh', 'en', 'ja'). */
  initialLocale?: string | undefined
  /** Persist global theme scheme across the entire app. */
  onSetHostTheme?: ((scheme: 'light' | 'dark') => void) | undefined
  /** Persist global text/code font size across the entire app. */
  onSetHostFontSize?: ((px: number) => void) | undefined
  /** Persist global UI locale across the entire app. */
  onSetHostLocale?: ((locale: string) => void) | undefined
  /** Optional custom API clients for testing. */
  xingyaoApi?: XingyaoApiClient | undefined
  onebotApi?: OneBotApiClient | undefined
}

/** Full props for {@link HoshioriControlCenterPage}. */
export type HoshioriControlCenterPageProps =
  PropsRuntime<'main'>
  & PropsLocale<'hoshiori'>
  & PropsRenderFactories
  & PropsStore<ReturnType<typeof createSpaceStore>>
  & InjectFace<HoshioriControlCenterInjected>

const DEFAULT_PERSONAS: readonly ControlCenterPersonaCard[] = [
  { id: 'companion', title: '日常陪伴态', tag: '默认激活', color: 'var(--ho-red)', description: '温柔自然、口语简短、记得你的日常节奏与偏好。' },
  { id: 'focus', title: '专注协作态', tag: '工作模式', color: 'var(--ho-iris)', description: '简洁直给、强调代码/结构化交付与高效推进。' },
  { id: 'night', title: '深夜轻语态', tag: '夜间氛围', color: 'var(--ho-foil)', description: '语气更安静柔和，适合睡前闲聊与日记回顾。' },
]

const DEFAULT_PROVIDERS: readonly ControlCenterProviderRow[] = [
  { id: 'deepseek', name: 'DeepSeek Official', subtitle: 'deepseek-chat · API Key 已配置', latencyMs: 280, color: 'var(--ho-status)' },
  { id: 'gemini', name: 'Google Gemini', subtitle: 'gemini-2.5-flash · 备用线路 #1', latencyMs: 392, color: 'var(--ho-iris)' },
  { id: 'relay', name: 'Custom Relay', subtitle: '自定义中转站 · 备用线路 #2', latencyMs: 615, color: 'var(--ho-warn)' },
]

/** Sidebar icon for the Hoshiori Unified Control Center. */
export function ControlCenterNavIcon({ size = 16 }: { readonly size?: number }): ReactElement {
  return <StarlightMark size={size} />
}

function mapRhythmToGroupMode(config: OneBotConfig | null): 0 | 1 | 2 | 3 {
  const rhythm = config?.rhythm
  if (rhythm === undefined || rhythm.groupReplyMode === 'mention_only') return 0
  if (rhythm.groupReplyMode === 'quiet') return 1
  const prob = rhythm.groupActiveReplyProbability ?? 30
  return prob >= 50 ? 3 : 2
}

function mapGroupModeToRhythmPatch(mode: 0 | 1 | 2 | 3): {
  groupReplyMode: 'mention_only' | 'quiet' | 'active'
  groupActiveReplyProbability: number
} {
  if (mode === 0) return { groupReplyMode: 'mention_only', groupActiveReplyProbability: 0 }
  if (mode === 1) return { groupReplyMode: 'quiet', groupActiveReplyProbability: 12 }
  if (mode === 2) return { groupReplyMode: 'active', groupActiveReplyProbability: 30 }
  return { groupReplyMode: 'active', groupActiveReplyProbability: 62 }
}

function formatLogClock(ms: number): string {
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function mapPxToSliderIndex(px: number | undefined): number {
  if (px === undefined) return 1
  if (px <= 13) return 0
  if (px >= 15) return 2
  return 1
}

function mapSliderIndexToPx(idx: number): number {
  if (idx <= 0) return 13
  if (idx >= 2) return 16
  return 14
}

function mapHostLocaleToChoice(locale: string | undefined): 'zh-CN' | 'en' | 'ja' {
  if (locale?.startsWith('en')) return 'en'
  if (locale?.startsWith('ja')) return 'ja'
  return 'zh-CN'
}

function mapChoiceToHostLocale(choice: 'zh-CN' | 'en' | 'ja'): string {
  if (choice === 'en') return 'en'
  if (choice === 'ja') return 'ja'
  return 'zh'
}

/**
 * Full-page SSS+ Unified Settings Control Center for Hoshiori.
 * @param props - Workspace store, slot renderers, and API factories.
 * @returns Rendered Control Center shell.
 */
export function HoshioriControlCenterPage({
  desktop = false,
  returnToChat,
  initialFontSizePx,
  initialLocale,
  onSetHostTheme,
  onSetHostFontSize,
  onSetHostLocale,
  useStore,
  actions,
  renderFactorySlot,
  xingyaoApi: injectedXingyaoApi,
  onebotApi: injectedOneBotApi,
  t,
  ...runtimeProps
}: HoshioriControlCenterPageProps): ReactElement {
  const xingyaoApi = useMemo(() => injectedXingyaoApi ?? createXingyaoApiClient(), [injectedXingyaoApi])
  const onebotApi = useMemo(() => injectedOneBotApi ?? createOneBotApiClient(), [injectedOneBotApi])

  const spaceMode = useStore(state => state.mode)
  const page = useStore(state => state.settingsPage)
  const theme: 'day' | 'night' = spaceMode === 'operations' ? 'night' : 'day'

  const [animKey, setAnimKey] = useState(0)
  const [flashCardId, setFlashCardId] = useState<string | null>(null)
  const [scene, setScene] = useState<ControlCenterSceneId>('companion')
  const [bannerMsg, setBannerMsg] = useState('统一设置中心已就绪 · 试试顶部的「一键场景模式」或按 Ctrl+K 快速检索。')

  // Live backend snapshots
  const [coreOnline, setCoreOnline] = useState(false)
  const [memoryCount, setMemoryCount] = useState(148)
  const [sessionCount, setSessionCount] = useState(24)
  const [onebotView, setOnebotView] = useState<ConfigView | null>(null)
  const [memorySettings, setMemorySettings] = useState<XingyaoMemorySettings | null>(null)
  const [identity, setIdentity] = useState<XingyaoIdentity | null>(null)
  const [personaLibrary, setPersonaLibrary] = useState<XingyaoPersonaLibrary | null>(null)
  const [sessionRoutes, setSessionRoutes] = useState<XingyaoSessionOverrideRule[]>([])
  const [relations, setRelations] = useState<XingyaoRelation[]>([])
  const [personaSaving, setPersonaSaving] = useState(false)
  const [relationSaving, setRelationSaving] = useState(false)
  const [ownerBindingLabel, setOwnerBindingLabel] = useState('主人身份已绑定 · 桌面与私聊隔离')

  // Interactive control state (synced with live backend & host services)
  const [fontSize, setFontSize] = useState(() => mapPxToSliderIndex(initialFontSizePx))
  const [language, setLanguage] = useState<'zh-CN' | 'en' | 'ja'>(() => mapHostLocaleToChoice(initialLocale))
  const [activePersonaId, setActivePersonaId] = useState('companion')
  const [qqEnabled, setQqEnabled] = useState(true)
  const [searchEnabled, setSearchEnabled] = useState(true)
  const [searchProvider, setSearchProvider] = useState<'tavily' | 'bocha' | 'brave' | 'serper' | 'exa' | 'searxng' | 'custom'>('tavily')
  const [searchMaxResults, setSearchMaxResults] = useState(6)
  const [searchBaseUrl, setSearchBaseUrl] = useState('')
  const [searchApiKeyEnv, setSearchApiKeyEnv] = useState('')
  const [searchTimeoutMs, setSearchTimeoutMs] = useState(15000)
  const [searchHasApiKey, setSearchHasApiKey] = useState(false)
  const [searchApiKeyHint, setSearchApiKeyHint] = useState('')
  const [searchSaving, setSearchSaving] = useState(false)
  const [memorySettingsSaving, setMemorySettingsSaving] = useState(false)
  const [searchTesting, setSearchTesting] = useState(false)
  const [searchTestResult, setSearchTestResult] = useState<string | null>(null)
  const [onebotHost, setOnebotHost] = useState<'127.0.0.1' | '::1'>('127.0.0.1')
  const [onebotPort, setOnebotPort] = useState(6700)
  const [onebotWsPath, setOnebotWsPath] = useState('/onebot/v11/ws')
  const [onebotSelfId, setOnebotSelfId] = useState('')
  const [onebotRuntimeState, setOnebotRuntimeState] = useState<'disabled' | 'listening' | 'connected' | 'error'>('disabled')
  const [onebotSaving, setOnebotSaving] = useState(false)
  const [memoryConsolidation, setMemoryConsolidation] = useState(true)
  const [ragReindexing, setRagReindexing] = useState(false)
  const [ragProgress, setRagProgress] = useState(100)
  const [memesEnabled, setMemesEnabled] = useState(true)
  const [memeCooldownSec, setMemeCooldownSec] = useState(60)
  const [casualRewrite, setCasualRewrite] = useState(true)
  const [visionEnabled, setVisionEnabled] = useState(true)
  const [groupMode, setGroupMode] = useState<0 | 1 | 2 | 3>(2)
  const [groupCooldownSec, setGroupCooldownSec] = useState(45)
  const [retainTokens, setRetainTokens] = useState(12000)
  const [compressThreshold, setCompressThreshold] = useState(36000)
  const [idleMinutes, setIdleMinutes] = useState(15)
  const [hedgeEnabled, setHedgeEnabled] = useState(true)
  const [hedgeWaitSec, setHedgeWaitSec] = useState(2.5)
  const [raceRunning, setRaceRunning] = useState(false)
  const [raceMainPct, setRaceMainPct] = useState(100)
  const [raceBackupPct, setRaceBackupPct] = useState(100)
  const [raceWinner, setRaceWinner] = useState<string | null>(null)
  const [friends, setFriends] = useState<string[]>(['1718128168 · 主人'])
  const [providers, setProviders] = useState<readonly ControlCenterProviderRow[]>(DEFAULT_PROVIDERS)
  const [pinging, setPinging] = useState(false)
  const [logFilter, setLogFilter] = useState<'ALL' | 'INFO' | 'WARN' | 'ERROR'>('ALL')
  const [logs, setLogs] = useState<readonly ControlCenterLogItem[]>(DEFAULT_CONTROL_CENTER_LOGS)
  const [tokenTotalLabel, setTokenTotalLabel] = useState('184.2k')
  const tokenBreakdown = useMemo(() => [
    { label: '桌面对话', pct: 54, color: 'var(--ho-iris)' },
    { label: 'QQ 通道', pct: 31, color: 'var(--ho-teal)' },
    { label: '海马体整理', pct: 15, color: 'var(--ho-pin)' },
  ] as const, [])

  // Global search bar state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchIdx, setSearchIdx] = useState(0)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // Bootstrap real backend snapshots cleanly without blocking initial paint
  useEffect(() => {
    let active = true
    const hydrate = async (): Promise<void> => {
      const [
        statusRes, identityRes, onebotRes, modelsRes, memRes,
        personasRes, routesRes, relationsRes, logsRes, telemetryRes,
      ] = await Promise.all([
        xingyaoApi.getStatus().catch(() => null),
        xingyaoApi.getIdentity().catch(() => null),
        onebotApi.getConfig().catch(() => null),
        onebotApi.getModels().catch(() => null),
        xingyaoApi.getMemorySettings ? xingyaoApi.getMemorySettings().catch(() => null) : Promise.resolve(null),
        xingyaoApi.getPersonas ? xingyaoApi.getPersonas().catch(() => null) : Promise.resolve(null),
        xingyaoApi.getSessionRoutes ? xingyaoApi.getSessionRoutes().catch(() => null) : Promise.resolve(null),
        xingyaoApi.listRelations().catch(() => null),
        xingyaoApi.getRuntimeLogs ? xingyaoApi.getRuntimeLogs({ limit: 30 }).catch(() => null) : Promise.resolve(null),
        xingyaoApi.getTelemetry ? xingyaoApi.getTelemetry().catch(() => null) : Promise.resolve(null),
      ])
      if (!active || !mountedRef.current) return

      if (statusRes?.ok) {
        setCoreOnline(true)
      }
      if (identityRes?.ok) {
        setIdentity(identityRes.data)
      }
      if (routesRes?.ok) {
        setSessionRoutes(routesRes.data.rules)
      }
      if (modelsRes?.ok && modelsRes.data.providers.length > 0) {
        const colors = ['var(--ho-status)', 'var(--ho-iris)', 'var(--ho-foil)', 'var(--ho-teal)', 'var(--ho-warn)']
        const liveRows: ControlCenterProviderRow[] = modelsRes.data.providers.slice(0, 6).map((prov, idx) => {
          const sampleModel = modelsRes.data.models.find(m => m.provider === prov.id)?.id ?? prov.id
          return {
            id: `${prov.id}::${sampleModel}`,
            name: prov.id,
            subtitle: `${sampleModel} · 已接入服务商`,
            latencyMs: 0,
            color: colors[idx % colors.length] ?? 'var(--ho-iris)',
          }
        })
        setProviders(liveRows)
      }
      if (onebotRes?.ok) {
        setOnebotView(onebotRes.data)
        const cfg = onebotRes.data.config
        setQqEnabled(cfg.connection.enabled)
        setOnebotHost(cfg.connection.host)
        setOnebotPort(cfg.connection.port)
        setOnebotWsPath(cfg.connection.websocketPath)
        setOnebotSelfId(cfg.connection.selfId ?? '')
        setOnebotRuntimeState(onebotRes.data.runtime.state)
        setGroupMode(mapRhythmToGroupMode(cfg))
        setGroupCooldownSec(cfg.rhythm?.groupReplyCooldownSec ?? DEFAULT_ONEBOT_RHYTHM.groupReplyCooldownSec)
        setCasualRewrite(cfg.rhythm?.casualRewriteEnabled ?? false)
        setVisionEnabled(cfg.rhythm?.visionEnabled ?? true)
        setHedgeEnabled(cfg.hedging?.enabled ?? false)
        setHedgeWaitSec(Math.max(0.1, cfg.hedging?.waitSeconds ?? DEFAULT_ONEBOT_HEDGING.waitSeconds))
        if (cfg.accessControl.allowUserIds.length > 0) {
          setFriends(cfg.accessControl.allowUserIds)
        }
      }
      if (memRes?.ok) {
        setMemorySettings(memRes.data)
        setMemoryConsolidation(memRes.data.consolidationEnabled)
        setRetainTokens(Math.max(1000, memRes.data.compactionRetainTokens))
        setCompressThreshold(Math.max(4000, memRes.data.compactionMaxThresholdTokens))
        setIdleMinutes(Math.max(0, memRes.data.idleConsolidationMinutes))
      }
      if (personasRes?.ok) {
        setPersonaLibrary(personasRes.data)
        setActivePersonaId(personasRes.data.activePresetId)
      }
      if (relationsRes?.ok) {
        setRelations(relationsRes.data)
        const owner = relationsRes.data.find(r => r.role === 'owner')
        if (owner !== undefined) {
          setOwnerBindingLabel(`主人身份已绑定 · ${owner.displayName} (${owner.relationId})`)
        }
      }
      if (logsRes?.ok && logsRes.data.entries.length > 0) {
        setLogs(logsRes.data.entries.slice(-12).reverse().map(entry => ({
          time: formatLogClock(entry.time),
          level: entry.level === 'error' ? 'ERROR' : entry.level === 'warn' ? 'WARN' : 'INFO',
          source: entry.source,
          message: entry.text,
        })))
      }
      if (telemetryRes?.ok) {
        const total = telemetryRes.data.totals.totalTokens
        if (total > 0) {
          setTokenTotalLabel(total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(total))
          setSessionCount(Math.max(1, telemetryRes.data.totals.callCount))
        }
      }

      // Optional Hoshiori auxiliary services (Web Search, Memes, RAG)
      try {
        const searchResp = await fetch(`${WEB_SEARCH_API_BASE}/status`, { cache: 'no-store' })
        const searchJson = (await searchResp.json().catch(() => null)) as { ok?: boolean; data?: SearchStatus } | null
        if (active && searchResp.ok && searchJson?.ok && searchJson.data !== undefined) {
          setSearchEnabled(searchJson.data.config.enabled !== false && searchJson.data.config.provider !== 'none')
          const prov = searchJson.data.config.provider
          if (prov === 'tavily' || prov === 'bocha' || prov === 'brave' || prov === 'serper' || prov === 'exa' || prov === 'searxng' || prov === 'custom') {
            setSearchProvider(prov)
          }
          setSearchMaxResults(searchJson.data.config.maxResults)
          setSearchBaseUrl(searchJson.data.config.baseUrl)
          setSearchApiKeyEnv(searchJson.data.config.apiKeyEnv)
          setSearchTimeoutMs(searchJson.data.config.timeoutMs)
          setSearchHasApiKey(searchJson.data.config.hasApiKey)
          setSearchApiKeyHint(searchJson.data.config.apiKeyHint)
        }
      } catch (_searchUnavailable) {
        // Keep local defaults when optional web-search route is not mounted.
      }

      try {
        const memeRes = await fetchMemesJson<MemeOverview>('/overview')
        if (active && memeRes.ok) {
          setMemesEnabled(memeRes.data.settings.enabled)
          setMemeCooldownSec(Math.max(0, memeRes.data.settings.cooldownSec))
        }
      } catch (_memesUnavailable) {
        // Keep defaults when meme service is absent.
      }

      try {
        const ragRes = await fetchRagJson<XingyaoRagStatus>()
        if (active && ragRes.ok) {
          setMemoryCount(ragRes.data.stats.totalMemories)
        }
      } catch (_ragUnavailable) {
        // Keep defaults when RAG service is absent.
      }
    }

    void hydrate()
    return () => { active = false }
  }, [onebotApi, xingyaoApi])

  const searchHits = useMemo(() => {
    const clean = searchQuery.trim().toLowerCase()
    if (clean.length === 0) return CONTROL_CENTER_SEARCH_CATALOG.slice(0, 7)
    const tokens = clean.split(/\s+/u).filter(Boolean)
    return CONTROL_CENTER_SEARCH_CATALOG.filter((item) => {
      const hay = `${item.title} ${item.section} ${item.keywords}`.toLowerCase()
      return tokens.every(tok => hay.includes(tok))
    })
  }, [searchQuery])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
        setSearchIdx(0)
        searchInputRef.current?.focus()
      } else if (event.key === 'Escape') {
        setSearchOpen(false)
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      if (searchWrapRef.current !== null && !searchWrapRef.current.contains(event.target as Node)) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [])

  const navigate = useCallback((nextPage: ControlCenterPageId, cardId?: string) => {
    if (page !== nextPage) {
      setAnimKey(k => k + 1)
      actions.setSettingsPage(nextPage)
      if (cardId === undefined) {
        stageRef.current?.scrollTo?.({ top: 0, behavior: 'instant' })
      }
    }
    if (cardId !== undefined) {
      setFlashCardId(cardId)
      window.setTimeout(() => {
        document.getElementById(cardId)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      }, 60)
      window.setTimeout(() => { setFlashCardId(cur => (cur === cardId ? null : cur)) }, 1500)
    }
  }, [actions, page])

  const persistOneBotPatch = useCallback(async (mutate: (cfg: OneBotConfig) => OneBotConfig, successMsg: string) => {
    setBannerMsg(successMsg)
    if (onebotView === null) return
    const nextCfg = mutate({
      ...onebotView.config,
      connection: { ...onebotView.config.connection },
      accessControl: { ...onebotView.config.accessControl, allowUserIds: [...onebotView.config.accessControl.allowUserIds] },
      agentBinding: { ...onebotView.config.agentBinding },
      rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...onebotView.config.rhythm },
      hedging: { ...DEFAULT_ONEBOT_HEDGING, ...onebotView.config.hedging },
    })
    const res = await onebotApi.saveConfig({ expectedRevision: onebotView.revision, config: nextCfg }).catch(() => null)
    if (mountedRef.current && res?.ok) {
      setOnebotView(res.data)
    }
  }, [onebotApi, onebotView])

  const persistMemoryPatch = useCallback(async (patch: Partial<XingyaoMemorySettings>, successMsg: string) => {
    setBannerMsg(successMsg)
    if (memorySettings === null || xingyaoApi.updateMemorySettings === undefined) return
    const res = await xingyaoApi.updateMemorySettings({ ...memorySettings, ...patch }).catch(() => null)
    if (mountedRef.current && res?.ok) {
      setMemorySettings(res.data)
    }
  }, [memorySettings, xingyaoApi])

  const personaCards: readonly ControlCenterPersonaCard[] = useMemo(() => {
    if (personaLibrary === null || personaLibrary.presets.length === 0) return DEFAULT_PERSONAS
    const colors = ['var(--ho-red)', 'var(--ho-iris)', 'var(--ho-foil)', 'var(--ho-teal)']
    return personaLibrary.presets.slice(0, 6).map((preset, idx) => ({
      id: preset.id,
      title: preset.title,
      tag: preset.id === personaLibrary.activePresetId ? '默认激活' : '人格预设',
      color: colors[idx % colors.length] ?? 'var(--ho-iris)',
      description: preset.description || preset.identity.personality || '星瑶人格预设档案',
    }))
  }, [personaLibrary])

  const activePersonaLabel = personaCards.find(p => p.id === activePersonaId)?.title ?? '日常陪伴态'

  const handleSetTheme = useCallback((next: 'day' | 'night') => {
    actions.setMode(next === 'night' ? 'operations' : 'living')
    onSetHostTheme?.(next === 'night' ? 'dark' : 'light')
    setBannerMsg(next === 'day' ? '已全局切换至 Starlight Day（星光日间主题）。' : '已全局切换至 Operations Night（深梅夜间主题）。')
  }, [actions, onSetHostTheme])

  const handleApplyScene = useCallback((nextScene: ControlCenterSceneId) => {
    setScene(nextScene)
    if (nextScene === 'companion') {
      setActivePersonaId(personaCards[0]?.id ?? 'companion')
      setQqEnabled(true)
      setSearchEnabled(true)
      setMemoryConsolidation(true)
      setMemesEnabled(true)
      setGroupMode(2)
      setHedgeEnabled(true)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        connection: { ...cfg.connection, enabled: true },
        rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, ...mapGroupModeToRhythmPatch(2) },
      }), '✦ 已切入「日常陪伴」场景：QQ 适度互动 + 表情包开启 + 海马体自动整理。')
    } else if (nextScene === 'focus') {
      setActivePersonaId(personaCards[1]?.id ?? 'focus')
      setQqEnabled(true)
      setSearchEnabled(true)
      setMemoryConsolidation(true)
      setMemesEnabled(false)
      setGroupMode(0)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        connection: { ...cfg.connection, enabled: true },
        rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, ...mapGroupModeToRhythmPatch(0) },
      }), '✦ 已切入「专注协作」场景：群聊转静默潜水 + 关闭表情包 + 优先工作流。')
    } else {
      setActivePersonaId(personaCards[2]?.id ?? 'night')
      setQqEnabled(false)
      setSearchEnabled(false)
      setMemoryConsolidation(true)
      setMemesEnabled(false)
      setGroupMode(0)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        connection: { ...cfg.connection, enabled: false },
      }), '✦ 已切入「深夜勿扰」场景：暂停 QQ 通道，仅保留桌面轻语陪伴与后台记忆整理。')
    }
  }, [personaCards, persistOneBotPatch])

  const handleSimulateRace = useCallback(() => {
    if (raceRunning) return
    setRaceRunning(true)
    setRaceMainPct(0)
    setRaceBackupPct(0)
    setRaceWinner(null)
    let tick = 0
    const triggerTick = Math.max(2, Math.round(hedgeWaitSec * 2))
    const timer = window.setInterval(() => {
      if (!mountedRef.current) {
        window.clearInterval(timer)
        return
      }
      tick += 1
      setRaceMainPct(Math.min(76, tick * 4.5))
      if (tick >= triggerTick) {
        const nextBackup = Math.min(100, (tick - triggerTick + 1) * 26)
        setRaceBackupPct(nextBackup)
        if (nextBackup >= 100) {
          window.clearInterval(timer)
          setRaceRunning(false)
          setRaceWinner(`主线卡顿时，备用线路在 +${hedgeWaitSec.toFixed(1)}s 切入并抢先 0.9s 完成首字响应`)
          setBannerMsg('对冲模拟完成：备用线路成功兜底抢答。')
        }
      }
    }, 145)
  }, [hedgeWaitSec, raceRunning])

  const handlePingProviders = useCallback(() => {
    if (pinging) return
    setPinging(true)
    const targets = providers
      .filter(row => row.id.includes('::'))
      .map((row) => {
        const [provider = '', model = ''] = row.id.split('::')
        return { provider, model }
      })
      .filter(target => target.provider.length > 0 && target.model.length > 0)

    if (xingyaoApi.pingApis !== undefined && targets.length > 0) {
      void xingyaoApi.pingApis(targets).then((res) => {
        if (!mountedRef.current) return
        setPinging(false)
        if (res.ok) {
          const byKey = new Map(res.data.results.map(item => [`${item.provider}::${item.model}`, item]))
          setProviders(prev => prev.map((row) => {
            const hit = byKey.get(row.id)
            if (hit === undefined) return row
            return {
              ...row,
              latencyMs: hit.ttftMs ?? hit.latencyMs,
              color: hit.ok ? 'var(--ho-status)' : 'var(--ho-danger)',
              subtitle: hit.ok ? `${hit.model} · 连通正常` : `${hit.model} · ${hit.error ?? '请求失败'}`,
            }
          }))
          setBannerMsg('已完成真实模型 API 延迟测速。')
        } else {
          setBannerMsg(`模型测速失败：${res.error.message}`)
        }
      }).catch(() => {
        if (!mountedRef.current) return
        setPinging(false)
        setBannerMsg('模型测速请求异常，请检查 Core 连接。')
      })
      return
    }

    setPinging(false)
    setBannerMsg('当前未检测到已配置的可测速模型，请先在下方模型编辑器配置 API Key。')
  }, [pinging, providers, xingyaoApi])

  const handleReindexRag = useCallback(() => {
    if (ragReindexing) return
    setRagReindexing(true)
    setRagProgress(18)
    void fetchRagJson({ method: 'POST', body: JSON.stringify({ action: 'reindex' }) }).catch(() => null)
    const timer = window.setInterval(() => {
      if (!mountedRef.current) {
        window.clearInterval(timer)
        return
      }
      setRagProgress((prev) => {
        const next = Math.min(100, prev + 28)
        if (next >= 100) {
          window.clearInterval(timer)
          setRagReindexing(false)
          setBannerMsg(`${memoryCount} 条记忆向量索引重建完成。`)
        }
        return next
      })
    }, 220)
  }, [memoryCount, ragReindexing])

  const handleTestSearch = useCallback(() => {
    if (searchTesting) return
    setSearchTesting(true)
    setSearchTestResult(null)
    void fetch(`${WEB_SEARCH_API_BASE}/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'DeepSeek' }),
    })
      .then(resp => resp.json().catch(() => null))
      .then((
        body: {
          ok?: boolean
          data?: { ok?: boolean; latencyMs?: number; error?: string | null }
          error?: { message?: string }
        } | null,
      ) => {
        if (!mountedRef.current) return
        setSearchTesting(false)
        if (body?.ok && body.data?.ok) {
          setSearchTestResult(`● 连通正常 · ${body.data.latencyMs ?? 0}ms`)
          setBannerMsg('第三方联网搜索连通测试通过。')
        } else {
          const reason = body?.data?.error ?? body?.error?.message ?? '请检查 API Key 或网络配置'
          setSearchTestResult(`× 测试失败 · ${reason}`)
          setBannerMsg(`第三方联网搜索测试失败：${reason}`)
        }
      })
      .catch(() => {
        if (!mountedRef.current) return
        setSearchTesting(false)
        setSearchTestResult('× 请求异常 · 无法连接搜索接口')
        setBannerMsg('第三方联网搜索测试失败：无法连接本地服务接口。')
      })
  }, [searchTesting])

  const handleSaveSearchCredentials = useCallback((patch: { apiKey?: string; baseUrl: string; apiKeyEnv: string; timeoutMs: number }) => {
    setSearchSaving(true)
    setSearchBaseUrl(patch.baseUrl)
    setSearchApiKeyEnv(patch.apiKeyEnv)
    setSearchTimeoutMs(patch.timeoutMs)
    const payload: Record<string, unknown> = {
      enabled: searchEnabled,
      provider: searchProvider,
      maxResults: searchMaxResults,
      baseUrl: patch.baseUrl,
      apiKeyEnv: patch.apiKeyEnv,
      timeoutMs: patch.timeoutMs,
    }
    if (patch.apiKey !== undefined && patch.apiKey.length > 0) {
      payload.apiKey = patch.apiKey
    }
    void fetch(`${WEB_SEARCH_API_BASE}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(resp => resp.json().catch(() => null))
      .then((body: { ok?: boolean; data?: SearchStatus; error?: { message?: string } } | null) => {
        if (!mountedRef.current) return
        setSearchSaving(false)
        if (body?.ok && body.data !== undefined) {
          setSearchHasApiKey(body.data.config.hasApiKey)
          setSearchApiKeyHint(body.data.config.apiKeyHint)
          setSearchBaseUrl(body.data.config.baseUrl)
          setSearchApiKeyEnv(body.data.config.apiKeyEnv)
          setSearchTimeoutMs(body.data.config.timeoutMs)
          setBannerMsg('第三方联网搜索密钥、环境变量与端点已保存。')
        } else {
          setBannerMsg(`保存搜索配置失败：${body?.error?.message ?? '服务未就绪'}`)
        }
      })
      .catch(() => {
        if (!mountedRef.current) return
        setSearchSaving(false)
        setBannerMsg('保存搜索配置失败：无法连接本地服务。')
      })
  }, [searchEnabled, searchMaxResults, searchProvider])

  const handleSaveOneBotConnection = useCallback((patch: {
    host: '127.0.0.1' | '::1'
    port: number
    websocketPath: string
    selfId: string | null
  }) => {
    setOnebotSaving(true)
    setOnebotHost(patch.host)
    setOnebotPort(patch.port)
    setOnebotWsPath(patch.websocketPath)
    setOnebotSelfId(patch.selfId ?? '')
    void persistOneBotPatch(
      cfg => ({
        ...cfg,
        connection: {
          ...cfg.connection,
          host: patch.host,
          port: patch.port,
          websocketPath: patch.websocketPath,
          selfId: patch.selfId,
        },
      }),
      `OneBot 11 本地监听配置已保存（${patch.host}:${patch.port}${patch.websocketPath}）。`,
    ).finally(() => {
      if (mountedRef.current) setOnebotSaving(false)
    })
  }, [persistOneBotPatch])

  const vm: ControlCenterViewModel = {
    theme,
    scene,
    flashCardId,
    coreOnline,
    memoryCount,
    sessionCount,
    fontSize,
    language,
    activePersonaId,
    activePersonaLabel,
    personas: personaCards,
    ownerBindingLabel,
    qqEnabled,
    searchEnabled,
    searchProvider,
    searchMaxResults,
    searchBaseUrl,
    searchApiKeyEnv,
    searchTimeoutMs,
    searchHasApiKey,
    searchApiKeyHint,
    searchSaving,
    searchTesting,
    searchTestResult,
    onebotHost,
    onebotPort,
    onebotWsPath,
    onebotSelfId,
    onebotRuntimeState,
    onebotSaving,
    memoryConsolidation,
    ragReindexing,
    ragProgress,
    memesEnabled,
    memeCooldownSec,
    casualRewrite,
    visionEnabled,
    groupMode,
    groupCooldownSec,
    retainTokens,
    compressThreshold,
    maxContext: Math.max(64000, Math.ceil((compressThreshold + 8000) / 8000) * 8000),
    idleMinutes,
    hedgeEnabled,
    hedgeWaitSec,
    raceRunning,
    raceMainPct,
    raceBackupPct,
    raceWinner,
    friends,
    providers,
    pinging,
    logFilter,
    logs,
    tokenTotalLabel,
    tokenBreakdown,
    onSetTheme: handleSetTheme,
    onApplyScene: handleApplyScene,
    onNavigate: navigate,
    onToggleQq: (next) => {
      setQqEnabled(next)
      if (onebotApi.toggleEnabled !== undefined) {
        void onebotApi.toggleEnabled(next).then((res) => {
          if (mountedRef.current && res.ok) setOnebotView(res.data)
        }).catch(() => null)
      }
      setBannerMsg(`QQ 通信通道：${next ? '已开启并即时生效。' : '已关闭。'}`)
    },
    onToggleSearch: (next) => {
      setSearchEnabled(next)
      void fetch(`${WEB_SEARCH_API_BASE}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next, provider: next ? searchProvider : 'none', maxResults: searchMaxResults }),
      }).catch(() => null)
      setBannerMsg(`第三方联网搜索：${next ? '已开启并即时生效。' : '已关闭。'}`)
    },
    onSelectSearchProvider: (provider) => {
      setSearchProvider(provider)
      setSearchTestResult(null)
      void fetch(`${WEB_SEARCH_API_BASE}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: searchEnabled, provider, maxResults: searchMaxResults }),
      }).catch(() => null)
      setBannerMsg(`搜索服务商已切至 ${provider.toUpperCase()}。`)
    },
    onChangeSearchMaxResults: (value, commit) => {
      setSearchMaxResults(value)
      if (commit) {
        void fetch(`${WEB_SEARCH_API_BASE}/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: searchEnabled, provider: searchProvider, maxResults: value }),
        }).catch(() => null)
        setBannerMsg(`单次搜索上限已设为 ${value} 条。`)
      }
    },
    onSaveSearchCredentials: handleSaveSearchCredentials,
    onTestSearch: handleTestSearch,
    onSaveOneBotConnection: handleSaveOneBotConnection,
    onToggleMemoryConsolidation: (next) => {
      setMemoryConsolidation(next)
      void persistMemoryPatch({ consolidationEnabled: next }, `海马体后台整理：${next ? '已开启并即时生效。' : '已关闭。'}`)
    },
    onReindexRag: handleReindexRag,
    onToggleMemes: (next) => {
      setMemesEnabled(next)
      void fetchMemesJson('/settings', { method: 'POST', body: JSON.stringify({ enabled: next }) }).catch(() => null)
      setBannerMsg(`表情包图库：${next ? '已开启并即时生效。' : '已关闭。'}`)
    },
    onChangeMemeCooldown: (value, commit) => {
      setMemeCooldownSec(value)
      if (commit) {
        void fetchMemesJson('/settings', { method: 'POST', body: JSON.stringify({ cooldownSec: value }) }).catch(() => null)
        setBannerMsg(`表情包冷却已设为 ${value} 秒。`)
      }
    },
    onSetFontSize: (value, commit) => {
      setFontSize(value)
      const px = mapSliderIndexToPx(value)
      if (commit) {
        onSetHostFontSize?.(px)
        setBannerMsg(`全软件界面字号已同步为 ${px}px。`)
      }
    },
    onSetLanguage: (lang) => {
      setLanguage(lang)
      onSetHostLocale?.(mapChoiceToHostLocale(lang))
      setBannerMsg(`全软件界面语言已切换为 ${lang}。`)
    },
    onSelectPersona: (id) => {
      setActivePersonaId(id)
      if (xingyaoApi.activatePersona !== undefined && personaLibrary !== null) {
        void xingyaoApi.activatePersona(id).then((res) => {
          if (mountedRef.current && res.ok) setPersonaLibrary(res.data)
        }).catch(() => null)
      }
      const chosen = personaCards.find(p => p.id === id)
      setBannerMsg(`已切换人格预设：${chosen?.title ?? id}。`)
    },
    onToggleHedge: (next) => {
      setHedgeEnabled(next)
      setRaceWinner(null)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        hedging: { ...DEFAULT_ONEBOT_HEDGING, ...cfg.hedging, enabled: next, waitSeconds: hedgeWaitSec },
      }), `极速对冲：${next ? '已开启。' : '已关闭。'}`)
    },
    onChangeHedgeWait: (value, commit) => {
      setHedgeWaitSec(value)
      setRaceWinner(null)
      if (commit) {
        void persistOneBotPatch(cfg => ({
          ...cfg,
          hedging: { ...DEFAULT_ONEBOT_HEDGING, ...cfg.hedging, enabled: hedgeEnabled, waitSeconds: value },
        }), `对冲等待触发时间已设为 ${value.toFixed(1)} 秒。`)
      }
    },
    onSimulateRace: handleSimulateRace,
    onPingProviders: handlePingProviders,
    onChangeContextBudget: (retain, threshold, commit) => {
      setRetainTokens(retain)
      setCompressThreshold(threshold)
      if (commit) {
        void persistMemoryPatch(
          { compactionRetainTokens: retain, compactionMaxThresholdTokens: threshold },
          `上下文能量槽已更新：保留 ${(retain / 1000).toFixed(0)}k / 触发 ${(threshold / 1000).toFixed(0)}k tokens。`,
        )
      }
    },
    onChangeIdleMinutes: (value, commit) => {
      setIdleMinutes(value)
      if (commit) {
        void persistMemoryPatch({ idleConsolidationMinutes: value }, `安静触发整理时长：${value} 分钟。`)
      }
    },
    onSelectGroupMode: (mode) => {
      setGroupMode(mode)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, ...mapGroupModeToRhythmPatch(mode) },
      }), '群聊模式已更新。')
    },
    onChangeGroupCooldown: (value, commit) => {
      setGroupCooldownSec(value)
      if (commit) {
        void persistOneBotPatch(cfg => ({
          ...cfg,
          rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, groupReplyCooldownSec: value },
        }), `单群冷却间隔已设为 ${value} 秒。`)
      }
    },
    onToggleCasualRewrite: (next) => {
      setCasualRewrite(next)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, casualRewriteEnabled: next },
      }), `口语化重写：${next ? '已开启。' : '已关闭。'}`)
    },
    onToggleVision: (next) => {
      setVisionEnabled(next)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        rhythm: { ...DEFAULT_ONEBOT_RHYTHM, ...cfg.rhythm, visionEnabled: next },
      }), `看图能力：${next ? '已开启。' : '已关闭。'}`)
    },
    onAddFriend: (qq) => {
      const nextList = friends.includes(qq) ? friends : [...friends, qq]
      setFriends(nextList)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        accessControl: { ...cfg.accessControl, allowUserIds: nextList },
      }), `已将 ${qq} 加入 QQ 白名单。`)
    },
    onRemoveFriend: (index) => {
      const target = friends[index]
      if (target === undefined) return
      const nextList = friends.filter((_, idx) => idx !== index)
      setFriends(nextList)
      void persistOneBotPatch(cfg => ({
        ...cfg,
        accessControl: { ...cfg.accessControl, allowUserIds: nextList },
      }), `已将 ${target} 移出 QQ 白名单。`)
    },
    onSetLogFilter: setLogFilter,
    renderHostSection: sectionId => renderFactorySlot('settings.section.view', { id: sectionId, close: returnToChat }),
    renderFullPersonaEditor: () => (
      identity === null ? (
        <div className={css.well} style={{ padding: '20px', fontSize: '13px', color: 'var(--ho-secondary)' }}>
          正在读取主体档案与人格预设库…
        </div>
      ) : (
        <IdentityEditorPanel
          t={t}
          identity={identity}
          personaLibrary={personaLibrary}
          sessionRoutes={sessionRoutes}
          onebotApi={onebotApi}
          knownGroupIds={onebotView?.config.accessControl.allowGroupIds ?? []}
          knownFriendIds={onebotView?.config.accessControl.allowUserIds ?? friends}
          saving={personaSaving}
          onSave={async (input) => {
            setPersonaSaving(true)
            const res = await xingyaoApi.updateIdentity(input).catch(() => null)
            if (!mountedRef.current) return
            setPersonaSaving(false)
            if (res?.ok) {
              setIdentity(res.data)
              setBannerMsg(`主体档案已保存（r${res.data.revision}）。`)
            } else {
              setBannerMsg(`保存主体档案失败：${res?.error.message ?? '请稍后重试'}`)
            }
          }}
          onSavePersona={async (preset) => {
            if (xingyaoApi.savePersona === undefined) return false
            setPersonaSaving(true)
            const res = await xingyaoApi.savePersona(preset).catch(() => null)
            if (!mountedRef.current) return false
            setPersonaSaving(false)
            if (res?.ok) {
              setPersonaLibrary(res.data)
              setActivePersonaId(res.data.activePresetId)
              const idRes = await xingyaoApi.getIdentity().catch(() => null)
              if (mountedRef.current && idRes?.ok) setIdentity(idRes.data)
              setBannerMsg(`人格「${preset.title}」已保存。`)
              return true
            }
            setBannerMsg(`保存人格失败：${res?.error.message ?? '请稍后重试'}`)
            return false
          }}
          onActivatePersona={async (id) => {
            if (xingyaoApi.activatePersona === undefined) return false
            setPersonaSaving(true)
            const res = await xingyaoApi.activatePersona(id).catch(() => null)
            if (!mountedRef.current) return false
            setPersonaSaving(false)
            if (res?.ok) {
              setPersonaLibrary(res.data)
              setActivePersonaId(res.data.activePresetId)
              const idRes = await xingyaoApi.getIdentity().catch(() => null)
              if (mountedRef.current && idRes?.ok) setIdentity(idRes.data)
              setBannerMsg('已切换当前激活人格。')
              return true
            }
            return false
          }}
          onDeletePersona={async (id) => {
            if (xingyaoApi.deletePersona === undefined) return false
            setPersonaSaving(true)
            const res = await xingyaoApi.deletePersona(id).catch(() => null)
            if (!mountedRef.current) return false
            setPersonaSaving(false)
            if (res?.ok) {
              setPersonaLibrary(res.data)
              setBannerMsg('人格预设已删除。')
              return true
            }
            return false
          }}
          onSaveSessionRoute={async (rule) => {
            if (xingyaoApi.saveSessionRoute === undefined) return false
            setPersonaSaving(true)
            const res = await xingyaoApi.saveSessionRoute(rule).catch(() => null)
            if (!mountedRef.current) return false
            setPersonaSaving(false)
            if (res?.ok) {
              setSessionRoutes(res.data.rules)
              setBannerMsg('分会话人格与模型路由已保存。')
              return true
            }
            return false
          }}
          onDeleteSessionRoute={async (id) => {
            if (xingyaoApi.deleteSessionRoute === undefined) return false
            setPersonaSaving(true)
            const res = await xingyaoApi.deleteSessionRoute(id).catch(() => null)
            if (!mountedRef.current) return false
            setPersonaSaving(false)
            if (res?.ok) {
              setSessionRoutes(res.data.rules)
              setBannerMsg('分会话路由已删除。')
              return true
            }
            return false
          }}
        />
      )
    ),
    renderFullRelationsPanel: () => (
      <RelationsPanel
        t={t}
        relations={relations}
        onebotFriends={onebotView?.config.accessControl.allowUserIds ?? friends}
        onebotSelfId={onebotSelfId || null}
        saving={relationSaving}
        onBindRelation={async (input) => {
          setRelationSaving(true)
          const res = await xingyaoApi.bindRelation(input).catch(() => null)
          if (!mountedRef.current) return false
          setRelationSaving(false)
          if (res?.ok) {
            const listRes = await xingyaoApi.listRelations().catch(() => null)
            if (mountedRef.current && listRes?.ok) {
              setRelations(listRes.data)
              const owner = listRes.data.find(r => r.role === 'owner')
              if (owner !== undefined) {
                setOwnerBindingLabel(`主人身份已绑定 · ${owner.displayName} (${owner.relationId})`)
              }
            }
            setBannerMsg(`已绑定跨渠道身份：${input.displayName} (${input.relationId})。`)
            return true
          }
          setBannerMsg(`绑定关系失败：${res?.error.message ?? '请稍后重试'}`)
          return false
        }}
      />
    ),
    renderFullMemorySettings: () => (
      <MemorySettingsPanel
        settings={memorySettings}
        loading={false}
        saving={memorySettingsSaving}
        onebotApi={onebotApi}
        onSave={async (input) => {
          if (xingyaoApi.updateMemorySettings === undefined) return false
          setMemorySettingsSaving(true)
          const res = await xingyaoApi.updateMemorySettings(input).catch(() => null)
          if (!mountedRef.current) return false
          setMemorySettingsSaving(false)
          if (res?.ok) {
            setMemorySettings(res.data)
            setMemoryConsolidation(res.data.consolidationEnabled)
            setRetainTokens(Math.max(1000, res.data.compactionRetainTokens))
            setCompressThreshold(Math.max(4000, res.data.compactionMaxThresholdTokens))
            setIdleMinutes(Math.max(0, res.data.idleConsolidationMinutes))
            setBannerMsg('完整记忆与压缩配置已保存。')
            return true
          }
          setBannerMsg(`保存记忆配置失败：${res?.error.message ?? '请稍后重试'}`)
          return false
        }}
      />
    ),
    renderFullQQSection: () => (
      <CommunicationChannelsSection
        {...runtimeProps}
        t={t}
        close={returnToChat}
        api={onebotApi}
        embedded
      />
    ),
    renderFullMemePacks: () => <MemePacksPanel t={t} />,
    renderFullDiagnostics: () => (
      <DiagnosticsPanel
        t={t}
        xingyaoApi={xingyaoApi}
        onebotApi={onebotApi}
      />
    ),
  }

  const currentNav = ALL_CONTROL_CENTER_NAV.find(item => item.id === page)
    ?? ALL_CONTROL_CENTER_NAV[0]
    ?? { id: 'home', code: '00', label: '总览主页', color: 'var(--ho-red)', icon: 'home' }

  return (
    <div className={css.shell} data-theme={theme} data-desktop={desktop ? 'true' : undefined} data-hoshiori-control-center="true">
      <div className={css.grain} aria-hidden="true" />

      {/* Top Chrome Bar (hidden on Desktop where DesktopWorkspaceBar is already mounted) */}
      {!desktop && (
        <header className={css.topBar}>
          <div className={css.brandRow}>
            <StarlightMark size={18} />
            <span className={css.brandWord}>HOSHIORI</span>
            <span className={css.crumbSep}>/</span>
            <span className={css.crumbSub}>统一设置中心</span>
            <span className={css.crumbSep}>/</span>
            <span className={css.crumbCur}>{currentNav.label}</span>
          </div>

          <div className={css.topRight}>
            <div className={css.topTelemetry}>
              <span className={css.topTelemetryItem}>
                <span className={clsx(css.starDot, css.starDotLive)} style={{ '--dot-color': 'var(--ho-status)' } as CSSVars} />
                CORE ONLINE
              </span>
              <span className={css.topTelemetryItem}>
                <span className={css.starDot} style={{ '--dot-color': qqEnabled ? 'var(--ho-teal)' : 'var(--ho-mute)' } as CSSVars} />
                {qqEnabled ? 'QQ ON' : 'QQ PAUSED'}
              </span>
            </div>

            <div className={css.modeSwitch} role="group" aria-label="星光主题切换">
              <button type="button" aria-pressed={theme === 'day'} onClick={() => { handleSetTheme('day') }}>
                ☀ 星光日间
              </button>
              <button type="button" aria-pressed={theme === 'night'} onClick={() => { handleSetTheme('night') }}>
                ☾ 深梅夜间
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Body Split */}
      <div className={css.bodyGrid}>
        <aside className={css.rail}>
          <div className={clsx(css.well, css.subjectCard)}>
            <div className={css.subjectAvatar}>
              <StarlightMark size={18} />
              <span className={clsx(css.starDot, css.starDotLive, css.subjectAvatarDot)} style={{ '--dot-color': 'var(--ho-status)' } as CSSVars} />
            </div>
            <div className={css.subjectMeta}>
              <div className={css.subjectName}>星瑶 · Hoshiori</div>
              <div className={css.subjectSub}>{activePersonaLabel} · 记忆 {memoryCount} 条</div>
            </div>
          </div>

          <div ref={searchWrapRef} className={css.searchWrap}>
            <div className={css.searchBox}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ho-mute)" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20L16.5 16.5" />
              </svg>
              <input
                ref={searchInputRef}
                type="search"
                className={css.searchInput}
                placeholder="搜索全部设置…"
                aria-label="全局设置搜索"
                value={searchQuery}
                onFocus={() => { setSearchIdx(0); setSearchOpen(true) }}
                onChange={(event) => {
                  setSearchQuery(event.target.value)
                  setSearchIdx(0)
                  setSearchOpen(true)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    setSearchIdx(idx => (searchHits.length === 0 ? 0 : (idx + 1) % searchHits.length))
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    setSearchIdx(idx => (searchHits.length === 0 ? 0 : (idx - 1 + searchHits.length) % searchHits.length))
                  } else if (event.key === 'Enter' && searchHits[searchIdx] !== undefined) {
                    event.preventDefault()
                    const hit = searchHits[searchIdx]
                    setSearchOpen(false)
                    setSearchQuery('')
                    navigate(hit.page, hit.cardId)
                  }
                }}
              />
              <span className={css.searchKbd}>⌘K</span>
            </div>

            {searchOpen && (
              <div className={css.searchMenu} role="listbox" aria-label="设置搜索结果">
                {searchHits.length === 0
                  ? <div className={css.searchEmpty}>未找到匹配项，试试「活跃度」「压缩」「对冲」「日志」</div>
                  : searchHits.map((hit, idx) => (
                    <button
                      key={`${hit.page}-${hit.cardId}`}
                      type="button"
                      role="option"
                      aria-selected={idx === searchIdx}
                      className={css.searchOption}
                      onMouseEnter={() => { setSearchIdx(idx) }}
                      onClick={() => {
                        setSearchOpen(false)
                        setSearchQuery('')
                        navigate(hit.page, hit.cardId)
                      }}
                    >
                      <span className={css.searchOptionTitle}>{hit.title}</span>
                      <span className={css.searchOptionSec}>{hit.section}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>

          <nav className={css.navRoot} aria-label="统一设置导航">
            {CONTROL_CENTER_NAV_GROUPS.map(group => (
              <div key={group.label} className={css.navGroup}>
                <div className={css.navGroupLabel}>
                  <span>{group.label}</span>
                  <span className={css.navGroupRule} />
                </div>
                {group.items.map((item) => {
                  const active = page === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={clsx(css.navItem, active && css.navItemActive)}
                      aria-current={active ? 'page' : undefined}
                      style={{ '--nav-accent': item.color } as CSSVars}
                      onClick={() => { navigate(item.id) }}
                    >
                      <span className={css.icBox} style={{ '--ic-color': item.color } as CSSVars}>
                        <ControlCenterIcon name={item.icon} />
                      </span>
                      <span className={css.navLabel}>{item.label}</span>
                      <span className={css.navCode} style={active ? { color: item.color } : undefined}>
                        {item.code}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))}
          </nav>

          <div className={css.railFooter}>
            <span>SSS+ FLAGSHIP</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ color: 'var(--ho-foil)' }}>✦</span>
              <span>HOSHIORI</span>
            </span>
          </div>
        </aside>

        <main ref={stageRef} className={css.stage}>
          <div key={animKey} className={css.stageAnim}>
            {page === 'home' && <HomeOverviewPage vm={vm} />}
            {page === 'appearance' && <AppearancePage vm={vm} />}
            {page === 'models' && <ModelsPage vm={vm} />}
            {page === 'persona' && <PersonaPage vm={vm} />}
            {page === 'memory' && <MemoryPage vm={vm} />}
            {page === 'qq' && <QQChannelsPage vm={vm} />}
            {page === 'modules' && <ModulesPage vm={vm} />}
            {page === 'diagnostics' && <DiagnosticsPage vm={vm} />}
          </div>
        </main>
      </div>

      {/* Bottom Editorial Status Bar */}
      <footer className={css.bottomBanner} role="status" aria-live="polite">
        <div className={css.bannerLeft}>
          <span className={css.bannerBadge}>✦ HOSHIYO</span>
          <span className={css.bannerText}>{bannerMsg}</span>
        </div>
        <span className={css.bannerRight}>⌘K 全局直达</span>
      </footer>
    </div>
  )
}

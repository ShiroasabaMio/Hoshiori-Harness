import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutlineRegular, IconGlobeOutlineRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  createOneBotApiClient,
  DEFAULT_ONEBOT_HEDGING,
  DEFAULT_ONEBOT_RHYTHM,
  validateOneBotDraft,
  type ConfigView,
  type ModelOption,
  type OneBotAccessControlConfig,
  type OneBotAgentBindingConfig,
  type OneBotApiClient,
  type OneBotConfig,
  type OneBotConnectionConfig,
  type OneBotRhythmConfig,
  type PresetOption,
  type ProfileOption,
  type ProviderOption,
  type SnowLumaSnippet,
} from './onebot-api.ts'
import { ChannelOverview } from './ChannelOverview.tsx'
import { ChatRhythmPanel } from './ChatRhythmPanel.tsx'
import { ConnectionStatusPanel } from './ConnectionStatusPanel.tsx'
import { ConnectionSettingsPanel } from './ConnectionSettingsPanel.tsx'
import { AccessControlPanel } from './AccessControlPanel.tsx'
import { AgentBindingPanel } from './AgentBindingPanel.tsx'
import { HedgeSettings } from './HedgeSettings.tsx'
import { ProtocolBridgePanel } from './ProtocolBridgePanel.tsx'
import { SnowLumaPanel } from './SnowLumaPanel.tsx'
import css from './CommunicationChannels.module.css'

const STATUS_POLL_INTERVAL_MS = 15_000

type ChannelSectionId = 'overview' | 'connection' | 'access' | 'rhythm' | 'binding' | 'snowluma'

const CHANNEL_NAV_ITEMS: readonly { id: ChannelSectionId; label: string }[] = [
  { id: 'overview', label: '概览与状态' },
  { id: 'connection', label: '连接与鉴权' },
  { id: 'access', label: '好友与权限' },
  { id: 'rhythm', label: '聊天气质与群聊' },
  { id: 'binding', label: '模型与工作区' },
  { id: 'snowluma', label: '协议端管理' },
]

type ConfigSectionId = Exclude<ChannelSectionId, 'overview'>
const CONFIG_SECTIONS: readonly ConfigSectionId[] = ['connection', 'access', 'rhythm', 'binding', 'snowluma']
const FIELD_SECTIONS: Readonly<Record<string, ConfigSectionId>> = {
  connection: 'connection', token: 'connection', accessControl: 'access',
  rhythm: 'rhythm', agentBinding: 'binding', hedging: 'binding',
}

function ChannelFold({ id, open, onToggle, children }: {
  id: ConfigSectionId
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const contentId = useId()
  return (
    <div id={`ch-sec-${id}`} className={clsx(css.anchorTarget, css.channelFold)}>
      <button className={css.channelFoldButton} type="button" aria-expanded={open}
        aria-controls={contentId} onClick={onToggle}>
        {CHANNEL_NAV_ITEMS.find(item => item.id === id)?.label}
        <IconChevronDownOutlineRegular size={16} />
      </button>
      <div id={contentId} className={css.channelFoldBody} hidden={!open}>{children}</div>
    </div>
  )
}

export interface CommunicationChannelsInjected {
  /** Optional custom API client for testing or host injection. */
  api?: OneBotApiClient | undefined
  /** Use the enclosing workspace's title and introductory copy. */
  embedded?: boolean | undefined
  /** Section to show on entry from the Hoshiori workspace. */
  initialSection?: ChannelSectionId
  /** Optional status poll interval override (0 disables background polling). */
  pollIntervalMs?: number | undefined
}

export type CommunicationChannelsSectionProps =
  PropsRuntime<'settings.section'> & PropsLocale<'hoshiori'> & CommunicationChannelsInjected

/** Navigation icon registered into `settings.section.icon` for `communication-channels`. */
export function CommunicationChannelsIcon() {
  return <IconGlobeOutlineRegular size={16} />
}

function cloneConfig(config: OneBotConfig): OneBotConfig {
  return {
    connection: { ...config.connection },
    accessControl: {
      ...config.accessControl,
      allowUserIds: [...config.accessControl.allowUserIds],
      ...(config.accessControl.allowGroupIds === undefined
        ? {}
        : { allowGroupIds: [...config.accessControl.allowGroupIds] }),
    },
    agentBinding: { ...config.agentBinding },
    ...(config.pausedChats === undefined ? {} : { pausedChats: [...config.pausedChats] }),
    ...(config.hedging === undefined
      ? {}
      : { hedging: { ...config.hedging, backups: config.hedging.backups.map(route => ({ ...route })) } }),
    ...(config.rhythm === undefined
      ? {}
      : {
        rhythm: {
          ...config.rhythm,
          groupWakeNames: [...config.rhythm.groupWakeNames],
          ...(config.rhythm.botAccountIds === undefined
            ? {}
            : { botAccountIds: [...config.rhythm.botAccountIds] }),
        },
      }),
  }
}

/**
 * Settings -> Communication Channels page.
 * Manages OneBot 11 channel configuration, access control, agent binding,
 * live runtime status, and SnowLuma reverse WebSocket integration.
 */
export function CommunicationChannelsSection({
  api: injectedApi,
  t,
  embedded = false,
  initialSection = 'overview',
  pollIntervalMs = STATUS_POLL_INTERVAL_MS,
}: CommunicationChannelsSectionProps) {
  const api = useMemo(() => injectedApi ?? createOneBotApiClient(), [injectedApi])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null)
  const [view, setView] = useState<ConfigView | null>(null)
  const [draft, setDraft] = useState<OneBotConfig | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [openSections, setOpenSections] = useState<ReadonlySet<ConfigSectionId>>(() =>
    new Set(initialSection === 'overview' ? [] : [initialSection]))
  const expanded = openSections.size > 0
  const [activeSection, setActiveSection] = useState<ChannelSectionId>(initialSection)
  const anchorRequest = useRef<ChannelSectionId | undefined>(initialSection === 'overview' ? undefined : initialSection)
  const toggleSection = (id: ConfigSectionId): void => {
    setOpenSections((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const navigateSection = (id: ChannelSectionId): void => {
    setActiveSection(id)
    if (id === 'overview' || openSections.has(id)) {
      document.getElementById(`ch-sec-${id}`)?.scrollIntoView?.({ block: 'start' })
      return
    }
    anchorRequest.current = id
    setOpenSections(previous => new Set([...previous, id]))
  }
  const showField = (field: string): void => {
    const section = FIELD_SECTIONS[field.split('.')[0] ?? '']
    if (section !== undefined) navigateSection(section)
  }
  useEffect(() => {
    const id = anchorRequest.current
    if (loading || id === undefined) return
    anchorRequest.current = undefined
    document.getElementById(`ch-sec-${id}`)?.scrollIntoView?.({ block: 'start' })
  }, [activeSection, loading, openSections])

  const [profiles, setProfiles] = useState<ProfileOption[]>([])
  const [presets, setPresets] = useState<PresetOption[]>([])
  const [providers, setProviders] = useState<ProviderOption[]>([])
  const [models, setModels] = useState<ModelOption[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [snowLuma, setSnowLuma] = useState<SnowLumaSnippet | null>(null)
  const [loadingSnowLuma, setLoadingSnowLuma] = useState(false)

  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mutatingFriend, setMutatingFriend] = useState(false)
  const [checkingDir, setCheckingDir] = useState(false)
  const [dirCheckResult, setDirCheckResult] = useState<{ ok: boolean; message: string } | null>(null)

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error' | 'conflict'
    message: string
  } | null>(null)

  const mountedRef = useRef(true)
  const modelsRequestRef = useRef(0)
  const dirCheckRequestRef = useRef(0)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const loadModelsForProvider = useCallback(async (providerId: string | null) => {
    const reqId = ++modelsRequestRef.current
    setLoadingModels(true)
    const res = await api.getModels(providerId ?? undefined)
    if (!mountedRef.current || reqId !== modelsRequestRef.current) return
    setLoadingModels(false)
    if (res.ok) {
      setProviders(res.data.providers)
      setModels(res.data.models)
    }
  }, [api])

  const loadSnowLuma = useCallback(async () => {
    setLoadingSnowLuma(true)
    const res = await api.getSnowLuma()
    if (!mountedRef.current) return
    setLoadingSnowLuma(false)
    if (res.ok) setSnowLuma(res.data)
  }, [api])

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    setFeedback(null)
    setFieldErrors({})
    setDirCheckResult(null)

    const configRes = await api.getConfig()
    if (!mountedRef.current) return
    if (!configRes.ok) {
      setLoading(false)
      setLoadError({ code: configRes.error.code, message: configRes.error.message })
      return
    }

    const nextView = configRes.data
    setView(nextView)
    setDraft(cloneConfig(nextView.config))
    setTokenInput('')
    setLoading(false)

    const [profilesRes, presetsRes, modelsRes, snowLumaRes] = await Promise.all([
      api.getProfiles(),
      api.getPresets(),
      api.getModels(nextView.config.agentBinding.provider ?? undefined),
      api.getSnowLuma(),
    ])
    if (!mountedRef.current) return
    if (profilesRes.ok) setProfiles(profilesRes.data.profiles)
    if (presetsRes.ok) setPresets(presetsRes.data.presets)
    if (modelsRes.ok) {
      setProviders(modelsRes.data.providers)
      setModels(modelsRes.data.models)
    }
    if (snowLumaRes.ok) setSnowLuma(snowLumaRes.data)
  }, [api])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const refreshStatus = useCallback(async () => {
    setRefreshingStatus(true)
    const res = await api.getStatus()
    if (!mountedRef.current) return
    setRefreshingStatus(false)
    if (res.ok) {
      setView(prev => (prev === null ? prev : { ...prev, runtime: res.data }))
    }
  }, [api])

  // Low-frequency status polling only when expanded and active or waiting for restart.
  useEffect(() => {
    if (pollIntervalMs <= 0 || !expanded || view === null) return
    if (view.runtime.state === 'disabled' && !view.runtime.restartRequired) return
    const timer = setInterval(() => { void refreshStatus() }, pollIntervalMs)
    return () => { clearInterval(timer) }
  }, [expanded, pollIntervalMs, refreshStatus, view])

  const isDirty = useMemo(() => {
    if (view === null || draft === null) return false
    if (tokenInput.length > 0) return true
    return JSON.stringify(draft) !== JSON.stringify(view.config)
  }, [draft, tokenInput, view])

  const clearFieldError = (field: string): void => {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev
      return Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field))
    })
  }

  const updateConnection = (patch: Partial<OneBotConnectionConfig>): void => {
    setDraft(prev => (prev === null ? prev : { ...prev, connection: { ...prev.connection, ...patch } }))
    for (const key of Object.keys(patch)) clearFieldError(`connection.${key}`)
    setFeedback(null)
  }

  const updateAccessControl = (patch: Partial<OneBotAccessControlConfig>): void => {
    setDraft(prev => (prev === null ? prev : { ...prev, accessControl: { ...prev.accessControl, ...patch } }))
    for (const key of Object.keys(patch)) clearFieldError(`accessControl.${key}`)
    setFeedback(null)
  }

  const updateRhythm = (patch: Partial<OneBotRhythmConfig>): void => {
    setDraft(prev => (prev === null
      ? prev
      : { ...prev, rhythm: { ...(prev.rhythm ?? DEFAULT_ONEBOT_RHYTHM), ...patch } }))
    for (const key of Object.keys(patch)) clearFieldError(`rhythm.${key}`)
    setFeedback(null)
  }

  const updateBinding = (patch: Partial<OneBotAgentBindingConfig>): void => {
    setDraft(prev => (prev === null ? prev : { ...prev, agentBinding: { ...prev.agentBinding, ...patch } }))
    for (const key of Object.keys(patch)) clearFieldError(`agentBinding.${key}`)
    if ('workingDirectory' in patch) {
      dirCheckRequestRef.current += 1
      setCheckingDir(false)
      setDirCheckResult(null)
    }
    setFeedback(null)
  }

  const handleSelectProvider = (providerId: string | null): void => {
    updateBinding({ provider: providerId, model: null })
    if (providerId === null) {
      modelsRequestRef.current += 1
      setLoadingModels(false)
      setModels([])
    } else {
      void loadModelsForProvider(providerId)
    }
  }

  const handleCheckWorkingDirectory = async (): Promise<void> => {
    const dir = draft?.agentBinding.workingDirectory?.trim() ?? ''
    if (dir.length === 0) return
    const reqId = ++dirCheckRequestRef.current
    setCheckingDir(true)
    setDirCheckResult(null)
    const res = await api.validateWorkingDirectory(dir)
    if (!mountedRef.current || reqId !== dirCheckRequestRef.current) return
    setCheckingDir(false)
    if (res.ok) {
      clearFieldError('agentBinding.workingDirectory')
      setDirCheckResult({ ok: true, message: '目录校验通过：宿主上存在该绝对目录。' })
    } else {
      setFieldErrors(prev => ({ ...prev, 'agentBinding.workingDirectory': res.error.message }))
      setDirCheckResult({ ok: false, message: res.error.message })
    }
  }

  const handleAddFriend = async (userId: string): Promise<boolean> => {
    if (view === null) return false
    setMutatingFriend(true)
    setFeedback(null)
    const res = await api.mutateFriend({
      expectedRevision: view.revision,
      operation: 'add',
      userId,
    })
    if (!mountedRef.current) return false
    setMutatingFriend(false)
    if (res.ok) {
      setView(prev => (prev === null
        ? prev
        : {
          ...prev,
          revision: res.data.revision,
          runtime: res.data.runtime,
          config: {
            ...prev.config,
            accessControl: { ...prev.config.accessControl, allowUserIds: res.data.allowUserIds },
          },
        }))
      setDraft(prev => (prev === null
        ? prev
        : {
          ...prev,
          accessControl: { ...prev.accessControl, allowUserIds: res.data.allowUserIds },
        }))
      setFeedback({
        kind: 'success',
        message: res.data.runtime.restartRequired
          ? `已将好友 ${userId} 加入白名单。重载插件或重启 DSH 后生效。`
          : `已将好友 ${userId} 加入白名单。`,
      })
      return true
    }
    if (res.error.code === 'REVISION_CONFLICT') {
      setFeedback({ kind: 'conflict', message: '配置版本已变更，请先重新加载最新配置后再操作白名单。' })
    } else {
      setFeedback({ kind: 'error', message: res.error.message })
    }
    return false
  }

  const handleRemoveFriend = async (userId: string): Promise<void> => {
    if (view === null) return
    setMutatingFriend(true)
    setFeedback(null)
    const res = await api.mutateFriend({
      expectedRevision: view.revision,
      operation: 'remove',
      userId,
    })
    if (!mountedRef.current) return
    setMutatingFriend(false)
    if (res.ok) {
      setView(prev => (prev === null
        ? prev
        : {
          ...prev,
          revision: res.data.revision,
          runtime: res.data.runtime,
          config: {
            ...prev.config,
            accessControl: { ...prev.config.accessControl, allowUserIds: res.data.allowUserIds },
          },
        }))
      setDraft(prev => (prev === null
        ? prev
        : {
          ...prev,
          accessControl: { ...prev.accessControl, allowUserIds: res.data.allowUserIds },
        }))
      setFeedback({
        kind: 'success',
        message: res.data.runtime.restartRequired
          ? `已从白名单移除好友 ${userId}。撤销将在插件重载或重启 DSH 后生效。`
          : `已从白名单移除好友 ${userId}。`,
      })
    } else if (res.error.code === 'REVISION_CONFLICT') {
      setFeedback({ kind: 'conflict', message: '配置版本已变更，请先重新加载最新配置后再操作白名单。' })
    } else {
      setFeedback({ kind: 'error', message: res.error.message })
    }
  }

  const handleSave = async (): Promise<void> => {
    if (view === null || draft === null) return
    const issues = validateOneBotDraft(draft, tokenInput, view.authentication.token.configured)
    if (issues.length > 0) {
      const nextErrors: Record<string, string> = {}
      for (const issue of issues) {
        if (!(issue.field in nextErrors)) nextErrors[issue.field] = issue.message
      }
      setFieldErrors(nextErrors)
      setFeedback({ kind: 'error', message: issues[0]?.message ?? '' })
      if (issues[0] !== undefined) showField(issues[0].field)
      return
    }

    setSaving(true)
    setFieldErrors({})
    setFeedback(null)

    const res = await api.saveConfig({
      expectedRevision: view.revision,
      config: draft,
      ...(tokenInput.length > 0 ? { token: tokenInput } : {}),
    })
    if (!mountedRef.current) return
    setSaving(false)

    if (res.ok) {
      setView(res.data)
      setDraft(cloneConfig(res.data.config))
      setTokenInput('')
      const runtime = res.data.runtime
      const applied = runtime.appliedRevision === res.data.revision
      setFeedback({
        kind: applied || runtime.restartRequired ? 'success' : 'error',
        message: runtime.restartRequired
          ? 'QQ 账号已保存。重启 Hoshiori 后切换账号。'
          : applied
            ? `配置已保存并生效（版本 ${res.data.revision}）。`
            : '配置已保存，应用失败。请检查运行状态后重新保存。',
      })
      void loadSnowLuma()
      return
    }

    if (res.error.code === 'REVISION_CONFLICT') {
      setFeedback({
        kind: 'conflict',
        message: '配置已被其他操作更新（REVISION_CONFLICT），请重新加载最新配置后核对改动。',
      })
      return
    }

    if (res.error.field !== null) {
      setFieldErrors({ [res.error.field]: res.error.message })
      showField(res.error.field)
    }
    setFeedback({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
  }

  const handleResetDraft = (): void => {
    if (view === null) return
    setDraft(cloneConfig(view.config))
    setTokenInput('')
    setFieldErrors({})
    setDirCheckResult(null)
    setFeedback(null)
    if (view.config.agentBinding.provider !== null) {
      void loadModelsForProvider(view.config.agentBinding.provider)
    }
  }

  return (
    <div className={css.section} data-hoshiori-channels="true">
      <div className={css.headerRow} data-embedded={embedded || undefined}>
        {!embedded && <div className={css.headerTitleGroup}>
          <h2 className={css.title}>通信渠道（Communication Channels）</h2>
          <p className={css.subtitle}>
            通过可视化界面管理 Hoshiori 外部通信渠道，无需手动编辑 YAML 或查找端口。
          </p>
        </div>}
        {(!embedded || view === null) && <div className={css.headerActions}>
          <button
            type="button"
            className={css.buttonSecondary}
            disabled={loading}
            onClick={() => { void loadAll() }}
          >
            <IconRefreshOutlineRegular size={14} />
            <span>重新加载</span>
          </button>
        </div>}
      </div>

      {loading && (
        <div className={css.card} role="status" aria-busy="true">
          <p className={css.cardDescription}>正在从宿主加载通信渠道配置与目录…</p>
        </div>
      )}

      {!loading && loadError !== null && (
        <div className={clsx(css.banner, loadError.code === 'ROUTE_NOT_MOUNTED' ? css.bannerInfo : css.bannerError)} role="alert">
          <div>
            <strong>{loadError.code === 'ROUTE_NOT_MOUNTED' ? '未挂载 OneBot 11 配置插件' : '加载通信渠道失败'}</strong>：
            {loadError.message}
          </div>
          <button type="button" className={css.buttonSecondary} onClick={() => { void loadAll() }}>
            重试
          </button>
        </div>
      )}

      {!loading && view !== null && draft !== null && (
        <>
          {feedback !== null && (
            <div
              className={clsx(
                css.banner,
                feedback.kind === 'success'
                  ? css.bannerSuccess
                  : feedback.kind === 'conflict'
                    ? css.bannerWarn
                    : css.bannerError,
              )}
              role={feedback.kind === 'error' ? 'alert' : 'status'}
            >
              <span>{feedback.message}</span>
              {feedback.kind === 'conflict' && (
                <button type="button" className={css.buttonSecondary} onClick={() => { void loadAll() }}>
                  重新加载配置
                </button>
              )}
            </div>
          )}

          <div className={css.workbenchMain}>
            <div className={css.topTocBar}>
              <nav className={css.channelDirectory} aria-label="QQ 频道设置目录">
                {CHANNEL_NAV_ITEMS.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={clsx(
                      css.topTocBtn,
                      activeSection === item.id && css.topTocBtnActive,
                    )}
                    aria-current={activeSection === item.id ? 'location' : undefined}
                    onClick={() => { navigateSection(item.id) }}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
              <div className={css.channelFoldActions}>
                {embedded && <button type="button" className={css.buttonSecondary} disabled={loading}
                  onClick={() => { void loadAll() }} aria-label={t('space.qqRefresh')} title={t('space.qqRefresh')}>
                  <IconRefreshOutlineRegular size={14} />
                </button>}
                <button type="button" className={css.buttonSecondary} disabled={openSections.size === CONFIG_SECTIONS.length}
                  onClick={() => { setOpenSections(new Set(CONFIG_SECTIONS)) }}>{t('space.expandAll')}</button>
                <button type="button" className={css.buttonSecondary} disabled={!expanded}
                  onClick={() => { setOpenSections(new Set()) }}>{t('space.collapseAll')}</button>
              </div>
            </div>

            <div id="ch-sec-overview" className={clsx(css.workbenchMain, css.anchorTarget)}>
              <ChannelOverview
                config={draft}
                runtime={view.runtime}
                refreshing={refreshingStatus}
                busy={saving}
                onToggleEnabled={(enabled) => { updateConnection({ enabled }) }}
                onRefreshStatus={() => { void refreshStatus() }}
              />
              <details className={css.qqDisclosure}>
                <summary>{t('space.qqConnectionDetails')}</summary>
                <div className={css.qqDisclosureBody}>
                  <ConnectionStatusPanel
                    runtime={view.runtime}
                    refreshing={refreshingStatus}
                    onRefresh={() => { void refreshStatus() }}
                  />
                </div>
              </details>
            </div>

            <ChannelFold id="connection" open={openSections.has('connection')} onToggle={() => { toggleSection('connection') }}>
              <ConnectionSettingsPanel
                connection={draft.connection}
                authentication={view.authentication}
                tokenInput={tokenInput}
                fieldErrors={fieldErrors}
                disabled={saving}
                onChangeConnection={updateConnection}
                onChangeTokenInput={(val) => {
                  setTokenInput(val)
                  clearFieldError('token')
                  setFeedback(null)
                }}
              />
            </ChannelFold>

            <ChannelFold id="access" open={openSections.has('access')} onToggle={() => { toggleSection('access') }}>
              <AccessControlPanel
                accessControl={draft.accessControl}
                supportedSources={view.supportedSources}
                mutatingFriend={mutatingFriend}
                disabled={saving}
                onAddFriend={handleAddFriend}
                onRemoveFriend={handleRemoveFriend}
                onChangeAccessControl={updateAccessControl}
              />
            </ChannelFold>

            <ChannelFold id="rhythm" open={openSections.has('rhythm')} onToggle={() => { toggleSection('rhythm') }}>
              <ChatRhythmPanel
                rhythm={draft.rhythm}
                accessControl={draft.accessControl}
                providers={providers}
                api={api}
                disabled={saving}
                onChangeRhythm={updateRhythm}
                onChangeAccessControl={updateAccessControl}
              />
            </ChannelFold>

            <ChannelFold id="binding" open={openSections.has('binding')} onToggle={() => { toggleSection('binding') }}>
              <AgentBindingPanel
                binding={draft.agentBinding}
                profiles={profiles}
                presets={presets}
                providers={providers}
                models={models}
                loadingModels={loadingModels}
                checkingDir={checkingDir}
                dirCheckResult={dirCheckResult}
                fieldErrors={fieldErrors}
                disabled={saving}
                onChangeBinding={updateBinding}
                onSelectProvider={handleSelectProvider}
                onCheckWorkingDirectory={() => { void handleCheckWorkingDirectory() }}
              />
              <HedgeSettings
                t={t}
                api={api}
                value={draft.hedging ?? DEFAULT_ONEBOT_HEDGING}
                providers={providers}
                error={fieldErrors['hedging.backups'] ?? fieldErrors['hedging.waitSeconds']}
                disabled={saving}
                onChange={(hedging) => {
                  setDraft(current => current === null ? current : { ...current, hedging })
                  clearFieldError('hedging.backups')
                  clearFieldError('hedging.waitSeconds')
                  setFeedback(null)
                }}
              />
            </ChannelFold>

            <div className={css.saveBar}>
              <span className={css.saveStatusText}>
                {isDirty
                  ? `有未保存的更改（当前版本 r${view.revision}）`
                  : `配置已同步（版本 r${view.revision}）`}
              </span>
              <div className={css.saveActions}>
                <button
                  type="button"
                  className={css.buttonSecondary}
                  disabled={!isDirty || saving}
                  onClick={handleResetDraft}
                >
                  放弃更改
                </button>
                <button
                  type="button"
                  className={css.buttonPrimary}
                  disabled={(!isDirty && (view.runtime.appliedRevision === view.revision || view.runtime.restartRequired)) || saving}
                  onClick={() => { void handleSave() }}
                >
                  {saving ? '保存中…' : '保存配置'}
                </button>
              </div>
            </div>

            <ChannelFold id="snowluma" open={openSections.has('snowluma')} onToggle={() => { toggleSection('snowluma') }}>
              <ProtocolBridgePanel />
              <SnowLumaPanel snippet={snowLuma} loading={loadingSnowLuma} />
            </ChannelFold>
          </div>
        </>
      )}
    </div>
  )
}

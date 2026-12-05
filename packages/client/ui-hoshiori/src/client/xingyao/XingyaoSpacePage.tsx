import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  HoshioriEmblem,
  IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  createOneBotApiClient,
  type OneBotApiClient,
  type RuntimeStatus as OneBotRuntimeStatus,
} from '../channels/onebot-api.ts'
import { CommunicationChannelsSection } from '../channels/CommunicationChannelsSection.tsx'
import {
  createXingyaoApiClient,
  type XingyaoApiClient,
  type XingyaoIdentity,
  type XingyaoIdentityInput,
  type XingyaoMemory,
  type XingyaoMemoryInput,
  type XingyaoMemoryQuery,
  type XingyaoMemorySettings,
  type XingyaoMemorySettingsInput,
  type XingyaoPersonaLibrary,
  type XingyaoPersonaSaveInput,
  type XingyaoRelation,
  type XingyaoRelationInput,
  type XingyaoSessionOverrideRule,
  type XingyaoSessionRouteSaveInput,
  type XingyaoStatus,
} from './xingyao-api.ts'
import { IdentityEditorPanel } from './IdentityEditorPanel.tsx'
import { DiagnosticsPanel } from './DiagnosticsPanel.tsx'
import { WebSearchSettingsPanel } from './WebSearchSettingsPanel.tsx'
import { MemePacksPanel } from './MemePacksPanel.tsx'
import { MemorySettingsPanel } from './MemorySettingsPanel.tsx'
import { MemoryVaultPanel } from './MemoryVaultPanel.tsx'
import { RelationsPanel } from './RelationsPanel.tsx'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'
import type { HoshioriKey } from '../locales.ts'
import { CoreReadout, LivingHome, OperationsHome } from './SpaceHome.tsx'
import type { createSpaceStore, MemorySubTabId, XingyaoTabId } from './space-store.ts'
import { SpaceModeSwitch } from './DesktopWorkspaceBar.tsx'

export interface XingyaoSpaceInjected {
  /** The window supplies mode controls in its top navigation. */
  desktop: boolean
  /** Navigate back to the active conversation workspace. */
  returnToChat: () => void
  /** Open the scheduled task panel if exposed to this client. */
  openSchedules: () => void
  hooks: { scheduleAvailable: HostObservable<boolean> }
  /** Optional custom API clients for testing. */
  xingyaoApi?: XingyaoApiClient | undefined
  onebotApi?: OneBotApiClient | undefined
}

export type XingyaoSpacePageProps =
  PropsRuntime<'main'> & PropsLocale<'hoshiori'> & InjectFace<XingyaoSpaceInjected>
  & PropsRenderSlots<'hoshiori.operations.schedule'>
  & PropsStore<ReturnType<typeof createSpaceStore>>

/** Sidebar icon for the Hoshiori workspace. */
export function XingyaoPanelIcon({ size = 16 }: { size?: number | undefined }) {
  return <HoshioriEmblem size={size} />
}

const tabs: readonly { id: XingyaoTabId; label: HoshioriKey }[] = [
  { id: 'overview', label: 'space.overview' },
  { id: 'identity', label: 'space.identity' },
  { id: 'memory', label: 'space.memory' },
  { id: 'relations', label: 'space.relations' },
  { id: 'channels', label: 'space.channels' },
  { id: 'memes', label: 'space.memes' },
  { id: 'diagnostics', label: 'space.diagnostics' },
  { id: 'modules', label: 'space.modules' },
]
const initialMemoryQuery: XingyaoMemoryQuery = { includeArchived: false }
const detailCopy: Record<Exclude<XingyaoTabId, 'overview'>, { title: HoshioriKey; hint: HoshioriKey }> = {
  identity: { title: 'space.identity', hint: 'space.profileHint' },
  memory: { title: 'space.memory', hint: 'space.memoryHint' },
  relations: { title: 'space.relations', hint: 'space.relationsHint' },
  channels: { title: 'space.channels', hint: 'space.channelHint' },
  memes: { title: 'space.memesTitle', hint: 'space.memesHint' },
  diagnostics: { title: 'space.diagnostics', hint: 'space.diagnosticsHint' },
  modules: { title: 'space.runtime', hint: 'space.moduleHint' },
}

/**
 * Render Xingyao's workspace and the existing private profile, memory and channel operations.
 * @param props - Mode and navigation state, localized copy and client API factories.
 */
export function XingyaoSpacePage({
  desktop, returnToChat,
  openSchedules,
  useScheduleAvailable,
  useStore,
  actions,
  renderSlot,
  xingyaoApi: injectedXingyaoApi,
  onebotApi: injectedOneBotApi,
  t,
  ...runtimeProps
}: XingyaoSpacePageProps) {
  const xingyaoApi = useMemo(() => injectedXingyaoApi ?? createXingyaoApiClient(), [injectedXingyaoApi])
  const onebotApi = useMemo(() => injectedOneBotApi ?? createOneBotApiClient(), [injectedOneBotApi])

  const mode = useStore(state => state.mode)
  const scheduleAvailable = useScheduleAvailable(value => value)
  const activeTab = useStore(state => state.tab)
  const memorySubTab = useStore(state => state.memorySubTab)
  const sessionTitle = runtimeProps.useSessions(state => Object.values(state.byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0 && !session.blank)?.title)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [status, setStatus] = useState<XingyaoStatus | null>(null)
  const [identity, setIdentity] = useState<XingyaoIdentity | null>(null)
  const [personaLibrary, setPersonaLibrary] = useState<XingyaoPersonaLibrary | null>(null)
  const [sessionRoutes, setSessionRoutes] = useState<XingyaoSessionOverrideRule[]>([])
  const [relations, setRelations] = useState<XingyaoRelation[]>([])
  const [memories, setMemories] = useState<XingyaoMemory[]>([])
  const [memoryQuery, setMemoryQuery] = useState(initialMemoryQuery)
  const [loadingMemories, setLoadingMemories] = useState(false)
  const [memorySettings, setMemorySettings] = useState<XingyaoMemorySettings | null>(null)
  const [loadingMemorySettings, setLoadingMemorySettings] = useState(false)
  const [onebotStatus, setOnebotStatus] = useState<OneBotRuntimeStatus | null>(null)
  const [onebotFriends, setOnebotFriends] = useState<string[]>([])
  const [onebotSelfId, setOnebotSelfId] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [channelToggling, setChannelToggling] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [profileError, setProfileError] = useState(false)
  const [memoryError, setMemoryError] = useState(false)
  const [relationError, setRelationError] = useState(false)
  const [loadingRelations, setLoadingRelations] = useState(false)
  const loadRequest = useRef(0)
  const memoryRequest = useRef(0)
  const loadedSections = useRef({
    identityExtras: false,
    relations: false,
    memories: false,
    memorySettings: false,
    friends: false,
  })

  const mountedRef = useRef(true)
  const isMounted = useCallback(() => mountedRef.current, [])
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const fetchMemories = useCallback(async (query: XingyaoMemoryQuery) => {
    const request = ++memoryRequest.current
    setLoadingMemories(true)
    setMemoryError(false)
    const res = await xingyaoApi.listMemories(query)
    if (!mountedRef.current || request !== memoryRequest.current) return
    setLoadingMemories(false)
    setMemoryError(!res.ok)
    setMemories(res.ok ? res.data : [])
    if (res.ok) loadedSections.current.memories = true
  }, [xingyaoApi])

  const loadRelations = useCallback(async () => {
    setLoadingRelations(true)
    const res = await xingyaoApi.listRelations()
    if (!mountedRef.current) return
    setLoadingRelations(false)
    setRelationError(!res.ok)
    setRelations(res.ok ? res.data : [])
    if (res.ok) loadedSections.current.relations = true
  }, [xingyaoApi])

  const loadFriends = useCallback(async () => {
    const res = await onebotApi.getFriends()
    if (!mountedRef.current) return
    setOnebotFriends(res.ok ? res.data.allowUserIds : [])
    if (res.ok) loadedSections.current.friends = true
  }, [onebotApi])

  const loadIdentityExtras = useCallback(async () => {
    const [personasRes, routesRes] = await Promise.all([
      xingyaoApi.getPersonas ? xingyaoApi.getPersonas() : Promise.resolve(null),
      xingyaoApi.getSessionRoutes ? xingyaoApi.getSessionRoutes() : Promise.resolve(null),
    ])
    if (!mountedRef.current) return
    setPersonaLibrary(personasRes?.ok ? personasRes.data : null)
    setSessionRoutes(routesRes?.ok ? routesRes.data.rules : [])
    if ((personasRes === null || personasRes.ok) && (routesRes === null || routesRes.ok)) {
      loadedSections.current.identityExtras = true
    }
  }, [xingyaoApi])

  const loadMemorySettings = useCallback(async () => {
    if (!xingyaoApi.getMemorySettings) return
    setLoadingMemorySettings(true)
    const res = await xingyaoApi.getMemorySettings()
    if (!mountedRef.current) return
    setLoadingMemorySettings(false)
    setMemorySettings(res.ok ? res.data : null)
    if (res.ok) loadedSections.current.memorySettings = true
  }, [xingyaoApi])

  /** Stage 1: Minimal shell bootstrap so the home stage becomes interactive immediately. */
  const loadCoreShell = useCallback(async () => {
    const request = ++loadRequest.current
    setLoading(true)
    setLoadError(null)
    const [statusRes, identityRes, obStatusRes] = await Promise.all([
      xingyaoApi.getStatus(),
      xingyaoApi.getIdentity(),
      onebotApi.getStatus(),
    ])
    if (!mountedRef.current || request !== loadRequest.current) return
    setLoading(false)
    setLoadError(statusRes.ok ? null : statusRes.error.message)
    setStatus(statusRes.ok ? statusRes.data : null)
    setProfileError(!identityRes.ok)
    setIdentity(identityRes.ok ? identityRes.data : null)
    setOnebotStatus(obStatusRes.ok ? obStatusRes.data : null)
    setOnebotSelfId(obStatusRes.ok
      ? obStatusRes.data.selfId ?? obStatusRes.data.appliedConfig?.connection.selfId ?? null
      : null)
  }, [onebotApi, xingyaoApi])

  useEffect(() => {
    loadedSections.current = {
      identityExtras: false,
      relations: false,
      memories: false,
      memorySettings: false,
      friends: false,
    }
    void loadCoreShell()
  }, [loadCoreShell])

  /** Stage 2: Load section-specific data lazily on tab entry without re-fetching on return. */
  useEffect(() => {
    if (activeTab === 'identity') {
      if (!loadedSections.current.identityExtras) void loadIdentityExtras()
      if (!loadedSections.current.friends) void loadFriends()
    } else if (activeTab === 'relations') {
      if (!loadedSections.current.relations) void loadRelations()
      if (!loadedSections.current.friends) void loadFriends()
    } else if (activeTab === 'memory') {
      if (memorySubTab === 'vault') {
        if (!loadedSections.current.memories) void fetchMemories(memoryQuery)
        if (!loadedSections.current.relations) void loadRelations()
      } else if (!loadedSections.current.memorySettings) {
        void loadMemorySettings()
      }
    }
  }, [activeTab, memorySubTab, memoryQuery, fetchMemories, loadFriends, loadIdentityExtras, loadMemorySettings, loadRelations])

  const refreshActiveSection = useCallback(async () => {
    await loadCoreShell()
    if (activeTab === 'identity') {
      await Promise.all([loadIdentityExtras(), loadFriends()])
    } else if (activeTab === 'relations') {
      await Promise.all([loadRelations(), loadFriends()])
    } else if (activeTab === 'memory') {
      if (memorySubTab === 'vault') {
        await Promise.all([fetchMemories(memoryQuery), loadRelations()])
      } else {
        await loadMemorySettings()
      }
    }
  }, [
    activeTab, memorySubTab, memoryQuery, fetchMemories,
    loadCoreShell, loadFriends, loadIdentityExtras, loadMemorySettings, loadRelations,
  ])

  const handleToggleChannel = async (enabled: boolean): Promise<void> => {
    if (!onebotApi.toggleEnabled) return
    setChannelToggling(true)
    setBanner(null)
    const res = await onebotApi.toggleEnabled(enabled)
    if (!mountedRef.current) return
    setChannelToggling(false)
    if (res.ok) {
      setOnebotStatus(res.data.runtime)
      const pendingRestart = res.data.runtime.restartRequired === true
      setBanner({
        kind: 'success',
        message: pendingRestart
          ? `${t('space.qqMasterSwitch')}：${t('space.restartBannerSaved', { state: t(enabled ? 'space.stateEnabled' : 'space.stateDisabled') })}`
          : `${t('space.qqMasterSwitch')}：${t(enabled ? 'space.qqMasterOn' : 'space.qqMasterOff')}`,
      })
    } else {
      setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    }
  }

  const handleSaveIdentity = async (input: XingyaoIdentityInput): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.updateIdentity(input)
    if (!mountedRef.current) return
    setSaving(false)
    if (res.ok) {
      setIdentity(res.data)
      setStatus(prev => (prev === null ? prev : { ...prev, identityRevision: res.data.revision }))
      setBanner({ kind: 'success', message: t('space.profileSaved', { revision: res.data.revision }) })
    } else {
      setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    }
  }

  const handleSaveMemory = async (input: XingyaoMemoryInput): Promise<boolean> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.saveMemory(input)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setBanner({ kind: 'success', message: t(input.id ? 'space.memoryUpdated' : 'space.memoryCreated') })
      void fetchMemories(memoryQuery)
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleDeleteMemory = async (id: string, revision: number): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.deleteMemory(id, revision)
    if (!mountedRef.current) return
    setSaving(false)
    if (res.ok) {
      setMemories(prev => prev.filter(item => item.id !== id))
      setBanner({ kind: 'success', message: t('space.memoryDeleted') })
    } else {
      setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    }
  }

  const handleSaveMemorySettings = async (input: XingyaoMemorySettingsInput): Promise<boolean> => {
    if (!xingyaoApi.updateMemorySettings) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.updateMemorySettings(input)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setMemorySettings(res.data)
      setBanner({ kind: 'success', message: t('space.memorySettingsSaved') })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleSavePersona = async (preset: XingyaoPersonaSaveInput): Promise<boolean> => {
    if (!xingyaoApi.savePersona) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.savePersona(preset)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setPersonaLibrary(res.data)
      const idRes = await xingyaoApi.getIdentity()
      if (isMounted() && idRes.ok) setIdentity(idRes.data)
      setBanner({ kind: 'success', message: t('space.personaSaved', { title: preset.title }) })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleActivatePersona = async (id: string): Promise<boolean> => {
    if (!xingyaoApi.activatePersona) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.activatePersona(id)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setPersonaLibrary(res.data)
      const idRes = await xingyaoApi.getIdentity()
      if (isMounted() && idRes.ok) setIdentity(idRes.data)
      const active = res.data.presets.find(p => p.id === res.data.activePresetId)
      setBanner({ kind: 'success', message: t('space.personaActivated', { title: active?.title ?? id }) })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleDeletePersona = async (id: string): Promise<boolean> => {
    if (!xingyaoApi.deletePersona) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.deletePersona(id)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setPersonaLibrary(res.data)
      setBanner({ kind: 'success', message: t('space.personaDeleted') })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleSaveSessionRoute = async (rule: XingyaoSessionRouteSaveInput): Promise<boolean> => {
    if (!xingyaoApi.saveSessionRoute) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.saveSessionRoute(rule)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setSessionRoutes(res.data.rules)
      setBanner({ kind: 'success', message: t('space.sessionRouteSaved') })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleDeleteSessionRoute = async (id: string): Promise<boolean> => {
    if (!xingyaoApi.deleteSessionRoute) return false
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.deleteSessionRoute(id)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setSessionRoutes(res.data.rules)
      setBanner({ kind: 'success', message: t('space.sessionRouteDeleted') })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleBindRelation = async (input: XingyaoRelationInput): Promise<boolean> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.bindRelation(input)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      const listRes = await xingyaoApi.listRelations()
      if (!isMounted()) return true
      if (listRes.ok) {
        setRelations(listRes.data)
        setStatus(prev => (prev === null ? prev : { ...prev, relationCount: listRes.data.length }))
      }
      setBanner({ kind: 'success', message: t('space.relationBound', { displayName: input.displayName, relationId: input.relationId }) })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const relationIds = useMemo(
    () => [...new Set(relations.map(r => r.relationId))],
    [relations],
  )

  const selectTab = (tab: XingyaoTabId, nextMemorySubTab?: MemorySubTabId) => {
    actions.setTab(tab)
    if (nextMemorySubTab !== undefined) actions.setMemorySubTab(nextMemorySubTab)
    setBanner(null)
  }
  const latestMemoryExcerpt = memories[0]?.content.trim() || undefined
  let panelError: string | null = null
  if (activeTab === 'identity' && profileError) panelError = t('space.profileError')
  else if (activeTab === 'memory' && memoryError) panelError = t('space.memoryError')
  else if (activeTab === 'relations' && relationError) panelError = t('space.relationError')
  const Home = mode === 'living' ? LivingHome : OperationsHome
  const details = activeTab === 'overview' ? undefined : detailCopy[activeTab]

  return (
    <div className={css.workspace} data-xingyao-space="true" data-space-mode={mode} data-space-view={activeTab}
      data-desktop-chrome={desktop || undefined}>
      <div className={css.inner}>
        {(!desktop || activeTab !== 'overview') && <header className={css.spaceHeader}>
          <div className={css.navigationRow}>
            <nav className={css.tabBar} aria-label={t('space.navigation')}>
              {(desktop ? tabs.filter(tab => tab.id !== 'overview') : tabs).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={activeTab === tab.id ? 'page' : undefined}
                  className={css.tab}
                  onClick={() => { selectTab(tab.id) }}
                >
                  {t(tab.label)}
                </button>
              ))}
            </nav>
            <div className={css.headerActions}>
              <button
                type="button"
                className={css.quietAction}
                aria-label={t('space.refresh')}
                title={t('space.refresh')}
                disabled={loading}
                onClick={() => { void refreshActiveSection() }}
              >
                <IconRefreshOutlineRegular size={16} />
              </button>
              {!desktop && <SpaceModeSwitch mode={mode} setMode={actions.setMode} t={t} />}
            </div>
          </div>
        </header>}

        {details !== undefined && (
          <header className={css.detailHeading} data-subject-view={activeTab}>
            <div className={css.detailHeadingText}>
              {activeTab === 'identity' && <div className={css.detailSubject}>{identity?.name ?? t('space.defaultName')}</div>}
              <h1>{t(details.title)}</h1>
              <p>{t(details.hint)}</p>
            </div>
            {activeTab === 'identity' && <div className={css.dossierArt} aria-hidden="true" />}
          </header>
        )}

        {banner !== null && (
          <div
            className={clsx(
              channelCss.banner,
              banner.kind === 'success' ? channelCss.bannerSuccess : channelCss.bannerError,
            )}
            role={banner.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{banner.message}</span>
          </div>
        )}

        {(panelError !== null || loadError !== null && (activeTab === 'overview' || activeTab === 'modules')) && (
          <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
            <span>{panelError ?? `${t('space.loadError')} · ${loadError}`}</span>
            <button type="button" className={channelCss.buttonSecondary} onClick={() => { void refreshActiveSection() }}>
              {t('space.retry')}
            </button>
          </div>
        )}

        {activeTab === 'overview' && (
          <Home
            t={t}
            desktop={desktop}
            name={identity?.name ?? t('space.defaultName')}
            core={status}
            coreError={loadError !== null}
            loading={loading}
            memoryExcerpt={latestMemoryExcerpt}
            channel={onebotStatus?.state}
            channelEnabled={onebotStatus?.enabled ?? false}
            channelToggling={channelToggling}
            channelRestartRequired={onebotStatus?.restartRequired === true}
            channelRecentError={onebotStatus?.recentError?.message ?? null}
            onToggleChannel={onebotApi.toggleEnabled ? (enabled) => { void handleToggleChannel(enabled) } : undefined}
            sessionTitle={sessionTitle}
            scheduleAvailable={scheduleAvailable}
            selectTab={selectTab}
            returnToChat={returnToChat}
            openSchedules={openSchedules}
            renderSlot={renderSlot}
          />
        )}

        {activeTab === 'identity' && identity !== null && (
          <IdentityEditorPanel
            t={t}
            identity={identity}
            personaLibrary={personaLibrary}
            sessionRoutes={sessionRoutes}
            onebotApi={onebotApi}
            knownGroupIds={onebotStatus?.appliedConfig?.accessControl.allowGroupIds ?? []}
            knownFriendIds={onebotFriends}
            saving={saving}
            onSave={handleSaveIdentity}
            onSavePersona={handleSavePersona}
            onActivatePersona={handleActivatePersona}
            onDeletePersona={handleDeletePersona}
            onSaveSessionRoute={handleSaveSessionRoute}
            onDeleteSessionRoute={handleDeleteSessionRoute}
          />
        )}
        {activeTab === 'identity' && identity === null && loading && <p role="status">{t('space.loading')}</p>}

        {activeTab === 'memory' && (
          <div className={css.memorySectionWrap}>
            <div className={css.subtabBar} role="tablist" aria-label={t('space.memorySubtabAria')}>
              <button
                type="button"
                role="tab"
                aria-selected={memorySubTab === 'vault'}
                className={clsx(css.subtabButton, memorySubTab === 'vault' && css.subtabButtonActive)}
                onClick={() => { actions.setMemorySubTab('vault'); setBanner(null) }}
              >
                {t('space.memorySubtabVault')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={memorySubTab === 'settings'}
                className={clsx(css.subtabButton, memorySubTab === 'settings' && css.subtabButtonActive)}
                onClick={() => { actions.setMemorySubTab('settings'); setBanner(null) }}
              >
                {t('space.memorySubtabSettings')}
              </button>
            </div>
            {memorySubTab === 'vault'
              ? (
                <MemoryVaultPanel
                  t={t}
                  memories={memories}
                  loading={loadingMemories}
                  saving={saving}
                  relationIds={relationIds}
                  query={memoryQuery}
                  onChangeQuery={(next) => {
                    setMemoryQuery(next)
                    void fetchMemories(next)
                  }}
                  onRefresh={() => { void fetchMemories(memoryQuery) }}
                  onSaveMemory={handleSaveMemory}
                  onDeleteMemory={handleDeleteMemory}
                />
              )
              : (
                <MemorySettingsPanel
                  settings={memorySettings}
                  loading={loadingMemorySettings}
                  saving={saving}
                  onebotApi={onebotApi}
                  onSave={handleSaveMemorySettings}
                />
              )}
          </div>
        )}

        {activeTab === 'relations' && loadingRelations && relations.length === 0 && <p role="status">{t('space.loading')}</p>}
        {activeTab === 'relations' && !relationError && (!loadingRelations || relations.length > 0) && (
          <RelationsPanel
            t={t}
            relations={relations}
            onebotFriends={onebotFriends}
            onebotSelfId={onebotSelfId}
            saving={saving}
            onBindRelation={handleBindRelation}
          />
        )}

        {activeTab === 'channels' && (
          <CommunicationChannelsSection
            {...runtimeProps}
            t={t}
            close={returnToChat}
            api={onebotApi}
            embedded
          />
        )}

        {activeTab === 'memes' && <MemePacksPanel />}

        {activeTab === 'diagnostics' && (
          <DiagnosticsPanel
            t={t}
            xingyaoApi={xingyaoApi}
            onebotApi={onebotApi}
          />
        )}

        {activeTab === 'modules' && (
          <div style={{ display: 'grid', gap: '20px' }}>
            <WebSearchSettingsPanel />
            <div className={css.consoleGrid}>
              <section className={css.consoleZone}>
                <h2>{t('space.modules')}</h2>
                {loading && <p className={css.runtimeNotice} role="status">{t('space.loading')}</p>}
                {status !== null && !loading && (status.modules.length === 0
                  ? <p className={css.runtimeNotice}>{t('space.moduleEmpty')}</p>
                  : <ul className={css.moduleList}>{status.modules.map(module => <li key={module}>{module}</li>)}</ul>)}
              </section>
              <section className={css.consoleZone}>
                <h2>{t('space.runtimeStatus')}</h2>
                <CoreReadout t={t} core={status} loading={loading} channel={onebotStatus?.state} />
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

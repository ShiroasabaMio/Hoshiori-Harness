/** Hoshiori module status and feature controls. */
import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HoshioriKey } from '../locales.ts'
import type { ConfigView, OneBotApiClient } from '../channels/onebot-api.ts'
import { BRIDGE_BASE, type BridgeStatusSnapshot } from '../channels/ProtocolBridgePanel.tsx'
import channelCss from '../channels/CommunicationChannels.module.css'
import { fetchMemesJson, type MemeOverview } from './MemePacksPanel.tsx'
import { fetchRagJson, type XingyaoRagStatus } from './MemoryRagSection.tsx'
import { WEB_SEARCH_API_BASE, WebSearchSettingsPanel, type SearchStatus } from './WebSearchSettingsPanel.tsx'
import type { ModuleId, ModuleLayout, ModuleTileSize, XingyaoApiClient, XingyaoMemorySettings } from './xingyao-api.ts'
import css from './XingyaoSpace.module.css'

type Status = 'active' | 'idle' | 'unconfigured' | 'error'
type View = { readonly enabled: boolean; readonly status: Status; readonly error?: string; readonly detail?: string }
type Module = {
  readonly id: ModuleId
  readonly title: HoshioriKey
  readonly description: HoshioriKey
  readonly switchLabel?: HoshioriKey
  readonly load: () => Promise<View>
  readonly save?: (enabled: boolean) => Promise<View>
}

type TileSize = ModuleTileSize
type Usage = { bytes: number; complete: boolean }
const layoutKey = 'hoshiori.module-board'
const refreshMs = 30_000
const tileSizes = ['small', 'wide', 'large'] as const
const sizeLabels = { small: 'space.tileSmall', wide: 'space.tileWide', large: 'space.tileLarge' } as const

function readLayout(): ModuleLayout {
  try {
    const value = JSON.parse(localStorage.getItem(layoutKey) ?? 'null') as Partial<ModuleLayout> | null
    if (Array.isArray(value?.order) && value.sizes && typeof value.sizes === 'object') {
      return { order: [...new Set(value.order)], sizes: value.sizes }
    }
  } catch (_unavailable) {
    return { order: [], sizes: {} }
  }
  return { order: [], sizes: {} }
}

function cacheLayout(layout: ModuleLayout): void {
  try {
    localStorage.setItem(layoutKey, JSON.stringify(layout))
  } catch (_unavailable) {
    // The Core also retains the owner's layout.
  }
}

function autoSize(bytes: number): TileSize {
  const min = 64 * 1024
  const max = 256 * 1024 ** 2
  const weight = Math.log(Math.min(max, Math.max(min, bytes)) / min) / Math.log(max / min)
  return weight < 1 / 3 ? 'small' : weight < 2 / 3 ? 'wide' : 'large'
}

function diskLabel(bytes: number): string {
  if (bytes < 1024) return String(bytes) + ' B'
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

function read<T>(result: { ok: true; data: T } | { ok: false; message: string } | { ok: false; error: { message: string } }): T {
  if (result.ok) return result.data
  throw new Error('message' in result ? result.message : result.error.message)
}

async function request<T>(base: string, patch?: object): Promise<T> {
  const response = await fetch(base + (patch === undefined ? '/status' : '/config'), patch === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  if (response.status === 404) throw new DOMException('Module is not mounted', 'NotFoundError')
  const result = await response.json() as { ok: true; data: T } | { ok: false; error: { message: string } }
  return read(result)
}

const statusKeys: Record<Status, HoshioriKey> = {
  active: 'space.moduleActive',
  idle: 'space.moduleIdle',
  unconfigured: 'space.moduleUnconfigured',
  error: 'space.moduleError',
}
const statusClasses: Record<Status, string | undefined> = {
  active: channelCss.badgeSuccess,
  idle: channelCss.badgeIdle,
  unconfigured: channelCss.badgeIdle,
  error: channelCss.badgeError,
}
const view = (enabled: boolean, status: Status = enabled ? 'active' : 'idle'): View => ({ enabled, status })

function qqView(result: ConfigView): View {
  const { config, runtime } = result
  const enabled = config.connection.enabled
  if (runtime.state === 'error' || runtime.restartRequired) {
    const error = runtime.recentError?.message
    return { ...view(enabled, 'error'), ...(error === undefined ? {} : { error }) }
  }
  if (!config.connection.selfId || !result.authentication.token.configured) return view(enabled, 'unconfigured')
  return view(enabled, runtime.connected ? 'active' : 'idle')
}

function bridgeView(result: BridgeStatusSnapshot): View {
  const state = result.probe.state
  return { ...view(result.config.autoStartWithCore, state === 'online' ? 'active'
    : state === 'conflict' ? 'error' : state === 'unconfigured' ? 'unconfigured' : 'idle'),
  detail: state === 'online' ? result.config.label + ' · ' + new Date(result.probe.checkedAt).toLocaleTimeString() : '',
  }
}

function searchView(result: SearchStatus): View {
  const configured = result.config.provider !== 'none'
  const enabled = configured && result.config.enabled !== false
  return { ...view(enabled, result.available ? 'active' : !configured || enabled ? 'unconfigured' : 'idle'),
    detail: result.presets.find(item => item.id === result.config.provider)?.label ?? '',
  }
}

function ModuleCard({ t, module, configure, usage, manual, onSize, onMove, onDrop }: PropsLocale<'hoshiori'> & {
  module: Module
  configure: () => void
  usage: Usage | undefined
  manual: TileSize | undefined
  onSize: (value: TileSize | undefined) => void
  onMove: (step: -1 | 1) => void
  onDrop: (id: string) => void
}) {
  const [snapshot, setSnapshot] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (saving) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = (): void => {
      void module.load().then((next) => {
        if (cancelled) return
        setSnapshot(next)
        setLoadError(null)
      }, (cause: unknown) => {
        if (cancelled) return
        if (cause instanceof DOMException && cause.name === 'NotFoundError') setSnapshot(view(false, 'unconfigured'))
        else setLoadError(cause instanceof Error ? cause.message : String(cause))
      }).finally(() => {
        if (cancelled) return
        setLoaded(true)
        timer = setTimeout(refresh, refreshMs)
      })
    }
    refresh()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [module, saving])

  const toggle = async (enabled: boolean): Promise<void> => {
    if (!module.save || saving) return
    setSaving(true)
    setError(null)
    try {
      setSnapshot(await module.save(enabled))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }
  const status = snapshot?.status ?? 'error'
  const message = error ?? loadError ?? snapshot?.error
  const switchLabel = t(module.switchLabel ?? 'space.moduleEnable')
  return (
    <article className={css.moduleTile} aria-label={t(module.title)}
      data-size={manual ?? autoSize(usage?.bytes ?? 0)} data-inactive={loaded && status !== 'active' || undefined}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-hoshiori-tile')) event.preventDefault() }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData('application/x-hoshiori-tile')
        if (!id) return
        event.preventDefault()
        onDrop(id)
      }}>
      <header className={css.tileHeader}>
        <h3>{t(module.title)}</h3>
        <details className={css.tileMenu}>
          <summary draggable aria-label={t('space.tileMenu', { title: t(module.title) })}
            onDragStart={(event) => {
              event.dataTransfer.setData('application/x-hoshiori-tile', module.id)
              event.dataTransfer.effectAllowed = 'move'
            }}>⋮</summary>
          <div className={css.tileChoices}>
            {([undefined, ...tileSizes] as const).map(choice => (
              <button key={choice ?? 'auto'} type="button" aria-pressed={manual === choice}
                onClick={(event) => {
                  onSize(choice)
                  const menu = event.currentTarget.closest('details')
                  menu?.removeAttribute('open')
                  menu?.querySelector('summary')?.focus()
                }}>
                {t(choice === undefined ? 'space.tileAuto' : sizeLabels[choice])}
              </button>
            ))}
            <button type="button" onClick={() => { onMove(-1) }}>{t('space.tileMoveEarlier')}</button>
            <button type="button" onClick={() => { onMove(1) }}>{t('space.tileMoveLater')}</button>
          </div>
        </details>
      </header>
      <p className={css.tileDescription}>{t(module.description)}</p>
      <div className={css.tileMeta}>
        <span className={clsx(channelCss.badge, loaded ? statusClasses[status] : channelCss.badgeIdle)}>
          {t(loaded ? statusKeys[status] : 'space.loading')}
        </span>
        {usage && <span title={t(usage.complete ? 'space.tileDisk' : 'space.tilePartial')}>
          {usage.complete ? '' : '≥ '}{diskLabel(usage.bytes)}
        </span>}
      </div>
      {snapshot?.detail && <p className={css.tileDetail}>{snapshot.detail}</p>}
      {message && <p className={channelCss.fieldError} role="alert">{message}</p>}
      <div className={css.tileActions}>
        {module.save !== undefined && (
          <Switch
            label={t('space.moduleSwitchLabel', { title: t(module.title), action: switchLabel })}
            title={switchLabel}
            checked={snapshot?.enabled === true}
            disabled={snapshot === null || saving || (module.id === 'search' && snapshot.status === 'unconfigured' && !snapshot.enabled)}
            onChange={(next) => { void toggle(next) }}
          />
        )}
        <button className={channelCss.buttonSecondary} type="button" onClick={configure}>{t('space.moduleConfigure')}</button>
      </div>
    </article>
  )
}

/** @param props - Loaded profile APIs, locale, and destinations for module configuration. */
export function FunctionalModules({ t, onebot, xingyao, navigate, openPlugins }: PropsLocale<'hoshiori'> & {
  onebot: OneBotApiClient
  xingyao: XingyaoApiClient
  navigate: (target: Module['id']) => void
  openPlugins?: (() => void) | undefined
}) {
  const [showSearch, setShowSearch] = useState(false)
  const [searchVersion, setSearchVersion] = useState(0)
  const [layout, setLayout] = useState(readLayout)
  const [saveError, setSaveError] = useState(false)
  const edits = useRef({ revision: 0, saved: Promise.resolve() })
  const [usage, setUsage] = useState<Record<string, Usage>>({})
  useEffect(() => {
    let active = true
    void xingyao.getModuleLayout?.().then((result) => {
      if (result.ok && active && edits.current.revision === 0) {
        setLayout(result.data)
        cacheLayout(result.data)
      }
    })
    return () => { active = false }
  }, [xingyao])
  useEffect(() => {
    const readUsage = xingyao.getModuleUsage
    if (!readUsage) return
    let active = true
    const refresh = (): void => {
      void readUsage().then((result) => { if (result.ok && active) setUsage(result.data) })
    }
    refresh()
    const timer = setInterval(refresh, refreshMs)
    return () => { active = false; clearInterval(timer) }
  }, [xingyao])
  const modules = useMemo((): Module[] => {
    const updateMemory = xingyao.updateMemorySettings
    const toggleQq = onebot.toggleEnabled
    const memoryView = (data: XingyaoMemorySettings) => view(data.consolidationEnabled)
    const ragView = ({ config, stats }: XingyaoRagStatus) => ({
      ...view(config.lexicalEnabled, config.lexicalEnabled || config.embeddingProvider !== 'none' && config.embeddingModel !== '' ? 'active' : 'idle'),
      detail: t('space.tileMemoryCount', { count: stats.totalMemories }),
    })
    const memesView = (data: MemeOverview) => ({
      ...view(data.settings.enabled),
      detail: t('space.tileMemeCount', { packs: data.packs.length, images: data.totalImages }),
    })
    return [
      {
        id: 'memory', title: 'space.moduleMemory', description: 'space.moduleMemoryHint', switchLabel: 'space.moduleConsolidation',
        load: async () => {
          if (!xingyao.getMemorySettings) return view(false, 'unconfigured')
          const result = memoryView(read(await xingyao.getMemorySettings()))
          const rag = await fetchRagJson<XingyaoRagStatus>()
          return rag.ok ? { ...result, detail: t('space.tileMemoryCount', { count: rag.data.stats.totalMemories }) } : result
        },
        ...(updateMemory ? {
          save: async (enabled: boolean) => memoryView(read(await updateMemory({ consolidationEnabled: enabled }))),
        } : {}),
      },
      {
        id: 'rag', title: 'space.moduleRag', description: 'space.moduleRagHint', switchLabel: 'space.moduleLexical',
        load: async () => ragView(read(await fetchRagJson<XingyaoRagStatus>())),
        save: async enabled => ragView(read(await fetchRagJson<XingyaoRagStatus>({
          method: 'POST', body: JSON.stringify({ action: 'save', config: { lexicalEnabled: enabled } }),
        }))),
      },
      {
        id: 'qq', title: 'space.moduleQq', description: 'space.moduleQqHint',
        load: async () => qqView(read(await onebot.getConfig())),
        ...(toggleQq ? { save: async (enabled: boolean) => qqView(read(await toggleQq(enabled))) } : {}),
      },
      {
        id: 'bridge', title: 'space.moduleBridge', description: 'space.moduleBridgeHint', switchLabel: 'space.moduleBridgeAutoStart',
        load: async () => bridgeView(await request<BridgeStatusSnapshot>(BRIDGE_BASE)),
        save: async enabled => bridgeView(await request<BridgeStatusSnapshot>(BRIDGE_BASE, { autoStartWithCore: enabled })),
      },
      {
        id: 'memes', title: 'space.moduleMemes', description: 'space.moduleMemesHint',
        load: async () => memesView(read(await fetchMemesJson<MemeOverview>('/overview'))),
        save: async enabled => memesView(read(await fetchMemesJson<MemeOverview>('/settings', {
          method: 'POST', body: JSON.stringify({ enabled }),
        }))),
      },
      {
        id: 'search', title: 'space.webSearchSettings', description: 'space.moduleSearchHint',
        load: async () => searchView(await request<SearchStatus>(WEB_SEARCH_API_BASE)),
        save: async enabled => searchView(await request<SearchStatus>(WEB_SEARCH_API_BASE, { enabled })),
      },
    ]
  }, [onebot, t, xingyao])

  const byId = new Map(modules.map(module => [module.id, module]))
  const order = [...new Set([...layout.order.filter(id => byId.has(id)), ...byId.keys()])]
  const commit = (next: ModuleLayout): void => {
    setLayout(next)
    cacheLayout(next)
    const queue = edits.current
    const revision = ++queue.revision
    const save = xingyao.updateModuleLayout
    if (save === undefined) return
    queue.saved = queue.saved.then(async () => {
      const result = await save(next)
      if (revision === queue.revision) setSaveError(!result.ok)
    })
  }
  const move = (id: Module['id'], index: number): void => {
    if (index < 0 || index >= order.length || order.indexOf(id) === index) return
    const next = order.filter(entry => entry !== id)
    next.splice(index, 0, id)
    commit({ ...layout, order: next })
  }

  return (
    <>
      <div className={css.moduleCards}>
        {order.map((id, index) => {
          const module = byId.get(id)
          if (!module) return null
          const size = layout.sizes[id]
          return (
            <ModuleCard
              key={module.id === 'search' ? `search-${searchVersion}` : module.id}
              t={t}
              module={module}
              usage={usage[id]}
              manual={tileSizes.some(choice => choice === size) ? size : undefined}
              onSize={(choice) => {
                const sizes = choice === undefined
                  ? Object.fromEntries(Object.entries(layout.sizes).filter(([key]) => key !== id))
                  : { ...layout.sizes, [id]: choice }
                commit({ ...layout, sizes })
              }}
              onMove={(step) => { move(id, index + step) }}
              onDrop={(source) => {
                const from = order.find(entry => entry === source)
                if (from !== undefined) move(from, index)
              }}
              configure={() => { if (module.id === 'search') setShowSearch(value => !value); else navigate(module.id) }}
            />
          )
        })}
      </div>
      {saveError && <p className={channelCss.fieldError} role="alert">{t('space.tileSaveFailed')}</p>}
      {showSearch && <WebSearchSettingsPanel t={t} onSaved={() => { setSearchVersion(version => version + 1) }} />}
      {openPlugins && (
        <button type="button" className={channelCss.buttonSecondary} onClick={openPlugins}>{t('space.moduleExternal')}</button>
      )}
    </>
  )
}

/**
 * Dedicated Hoshiori Subject Workspace registration module.
 * Isolated from General Settings chrome so the workspace can be extracted
 * cleanly into a standalone package while remaining a first-class top-level
 * main panel (`id: 'xingyao'`) in Hoshiori's App Shell.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-schedule/client'
import type { HoshioriKey } from '../locales.ts'
import { createSpaceStore } from './space-store.ts'
import { DesktopWorkspaceBar, type DesktopWorkspaceInjected } from './DesktopWorkspaceBar.tsx'
import {
  OperationsSchedule,
  type OperationsScheduleInjected,
  type OperationsScheduleSnapshot,
} from './OperationsSchedule.tsx'
import {
  XingyaoPanelIcon,
  XingyaoSpacePage,
  type XingyaoSpaceInjected,
} from './XingyaoSpacePage.tsx'
import {
  ControlCenterNavIcon,
  HoshioriControlCenterPage,
  type HoshioriControlCenterInjected,
} from '../settings/HoshioriControlCenterPage.tsx'

/** Stable panel identifier for Hoshiori's native Subject Workspace. */
export const HOSHIORI_WORKSPACE_PANEL_ID = 'xingyao' as MainPanelId
/** Stable panel identifier for Hoshiori's SSS+ Unified Settings Control Center. */
export const HOSHIORI_SETTINGS_PANEL_ID = 'hoshiori-settings' as MainPanelId
const SCHEDULE_PANEL_ID = 'schedules' as MainPanelId

/**
 * Mount Hoshiori's top-level Subject Workspace into the App Shell's `main`
 * and `sidebar.panellist` slots.
 * @param ctx - Client root context.
 * @param t - Localized settings translator.
 * @param localeNamespace - Locale namespace owning the navigation label.
 */
export function registerHoshioriWorkspace(
  ctx: ClientContext,
  t: (key: HoshioriKey) => string,
  localeNamespace: 'hoshiori',
): void {
  const desktop = '__HOSHIORI_DESKTOP__' in globalThis
  const handle = createSpaceStore()
  const instance = handle.create()
  const store: typeof handle = { ...handle, create: () => instance }
  let showOnLaunch = desktop
  const scheduleAvailable = {
    getSnapshot: () => ctx.slots.entries('main').some(entry => entry.options.key === SCHEDULE_PANEL_ID),
    subscribe: (listener: () => void) => ctx.slots.subscribe('main', listener),
  }
  const openHome = () => { ctx.get('layout')?.selectPanel(HOSHIORI_WORKSPACE_PANEL_ID) }
  const openSettings = (page?: import('../settings/control-center-types.ts').ControlCenterPageId) => {
    if (page !== undefined) instance.actions.setSettingsPage(page)
    ctx.get('layout')?.selectPanel(HOSHIORI_SETTINGS_PANEL_ID)
  }
  if (typeof window !== 'undefined') {
    const onOpenSection = (event: Event) => {
      const sectionId = (event as CustomEvent<string | undefined>).detail
      const map: Record<string, import('../settings/control-center-types.ts').ControlCenterPageId> = {
        general: 'appearance',
        models: 'models',
        'agent-presets': 'persona',
        'communication-channels': 'qq',
        'hoshiori-web-search': 'modules',
        plugins: 'modules',
        account: 'home',
      }
      openSettings(sectionId !== undefined ? (map[sectionId] ?? 'home') : 'home')
    }
    ctx.effect(() => {
      window.addEventListener('hoshiori:open-settings-section', onOpenSection)
      return () => { window.removeEventListener('hoshiori:open-settings-section', onOpenSection) }
    }, 'ui-hoshiori: unified settings handoff')
  }
  const returnToChat = () => { ctx.get('layout')?.selectPanel(null) }
  const openSchedules = () => {
    if (scheduleAvailable.getSnapshot()) ctx.get('layout')?.selectPanel(SCHEDULE_PANEL_ID)
  }

  // Bidirectional sync between Hoshiori's Living/Operations mode and the host global theme
  // so Chat, Sidebar, Xingyao Space, and Control Center always stay in the exact same light/dark scheme.
  ctx.inject(['theme'], (themeCtx) => {
    let syncing = false
    const syncFromHost = (scheme: 'light' | 'dark'): void => {
      const targetMode = scheme === 'dark' ? 'operations' : 'living'
      if (instance.getSnapshot().mode === targetMode) return
      syncing = true
      try {
        instance.actions.setMode(targetMode)
      } finally {
        syncing = false
      }
    }
    syncFromHost(themeCtx.theme.getTheme().active.colorScheme)
    const stopHost = themeCtx.on('theme/change', (snapshot) => {
      syncFromHost(snapshot.active.colorScheme)
    })
    const stopStore = instance.subscribe(() => {
      if (syncing) return
      const targetScheme = instance.getSnapshot().mode === 'operations' ? 'dark' : 'light'
      if (themeCtx.theme.getTheme().active.colorScheme !== targetScheme) {
        themeCtx.theme.setPresentationScheme(undefined)
        themeCtx.theme.setTheme(targetScheme)
      }
    })
    themeCtx.effect(() => () => {
      stopHost()
      stopStore()
    }, 'ui-hoshiori: host theme bidirectional sync')
  })
  if (desktop) {
    ctx.slots.inject('shell.header', function* () {
      const theme = ctx.get('theme')
      const layout = ctx.get('layout')
      const resolveScheme = (): 'dark' | undefined => {
        const activePanel = layout?.panelInfo.getSnapshot().activePanelId
        const inSpace = layout === undefined
          || activePanel === HOSHIORI_WORKSPACE_PANEL_ID
          || activePanel === HOSHIORI_SETTINGS_PANEL_ID
        return inSpace && instance.getSnapshot().mode === 'operations' ? 'dark' : undefined
      }
      let applied = resolveScheme()
      theme?.setPresentationScheme(applied)
      const syncScheme = () => {
        const next = resolveScheme()
        if (next === applied) return
        applied = next
        theme?.setPresentationScheme(applied)
      }
      const stopMode = instance.subscribe(syncScheme)
      const stopPanel = layout?.panelInfo.subscribe(syncScheme)
      yield () => { stopMode(); stopPanel?.(); theme?.setPresentationScheme(undefined) }
      yield ctx.slots.register({
        name: 'shell.header',
        locale: localeNamespace,
        store,
        inject: (): DesktopWorkspaceInjected => ({
          openHome, openSettings, returnToChat, openSchedules,
          homePanel: HOSHIORI_WORKSPACE_PANEL_ID,
          settingsPanel: HOSHIORI_SETTINGS_PANEL_ID,
          schedulePanel: SCHEDULE_PANEL_ID,
          hooks: { scheduleAvailable },
        }),
      }, DesktopWorkspaceBar)
    })
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main',
      key: HOSHIORI_WORKSPACE_PANEL_ID,
      locale: localeNamespace,
      store,
      children: { 'hoshiori.operations.schedule': { kind: 'single', scope: 'root' } },
      inject: (): XingyaoSpaceInjected => ({
        desktop, returnToChat, openSchedules,
        openControlCenter: openSettings,
        openPlugins: () => { ctx.get('layout')?.selectPanel('plugins' as MainPanelId) },
        hooks: { scheduleAvailable },
      }),
    }, XingyaoSpacePage)
    yield ctx.slots.register({
      name: 'main',
      key: HOSHIORI_SETTINGS_PANEL_ID,
      locale: localeNamespace,
      store,
      inject: (): HoshioriControlCenterInjected => ({
        desktop,
        returnToChat,
        initialFontSizePx: ctx.get('theme')?.getTheme().fontSizes.text,
        initialLocale: ctx.locale.getSnapshot().active,
        onSetHostTheme: (scheme) => {
          const themeSvc = ctx.get('theme')
          themeSvc?.setPresentationScheme(undefined)
          themeSvc?.setTheme(scheme)
        },
        onSetHostFontSize: (px) => {
          const themeSvc = ctx.get('theme')
          themeSvc?.setFontSize('text', px)
          themeSvc?.setFontSize('code', Math.max(12, px - 1))
        },
        onSetHostLocale: (locale) => { ctx.locale.setLocale(locale) },
      }),
    }, HoshioriControlCenterPage)
    if (showOnLaunch) {
      showOnLaunch = false
      ctx.get('layout')?.selectPanel(HOSHIORI_WORKSPACE_PANEL_ID, { startup: true })
    }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: HOSHIORI_WORKSPACE_PANEL_ID,
    order: -10,
    label: () => t('xingyao.nav'),
    locale: localeNamespace,
  }, XingyaoPanelIcon))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: HOSHIORI_SETTINGS_PANEL_ID,
    order: -9,
    label: () => t('settings.nav'),
    locale: localeNamespace,
  }, ControlCenterNavIcon))

  // Consume the Host schedule catalog directly from ui-hoshiori so ui-schedule
  // remains completely decoupled from Hoshiori's Operations home.
  ctx.inject(['remote', 'remote.schedule', 'remoteAccess'], (scheduleCtx) => {
    scheduleCtx.remoteAccess.whenAccess('schedule/catalog', function* () {
      let snapshot: OperationsScheduleSnapshot = { status: 'loading', records: [] }
      let disposed = false
      let requestId = 0
      const listeners = new Set<() => void>()
      const notify = (): void => {
        for (const listener of listeners) listener()
      }
      const load = async (): Promise<void> => {
        const current = ++requestId
        try {
          const result = await scheduleCtx.remote.schedule.catalog()
          if (disposed || current !== requestId) return
          snapshot = result.ok
            ? { status: 'ready', records: result.value }
            : { status: 'error', records: snapshot.records }
        } catch {
          if (disposed || current !== requestId) return
          snapshot = { status: 'error', records: snapshot.records }
        }
        notify()
      }
      const catalog: HostObservable<OperationsScheduleSnapshot> = {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
      const stopChanged = scheduleCtx.remote.$on('schedule/changed', () => { void load() })
      const stopReset = scheduleCtx.on('connection/reset', () => { void load() })
      yield () => {
        disposed = true
        stopChanged()
        stopReset()
        listeners.clear()
      }
      void load()
      yield scheduleCtx.slots.inject('hoshiori.operations.schedule', () => scheduleCtx.slots.register({
        name: 'hoshiori.operations.schedule',
        locale: localeNamespace,
        inject: (): OperationsScheduleInjected => ({
          hooks: { catalog },
          onRetry: load,
          openSchedules,
        }),
      }, OperationsSchedule))
    })
  })
}

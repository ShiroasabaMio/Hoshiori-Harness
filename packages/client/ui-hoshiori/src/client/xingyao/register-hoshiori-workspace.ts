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

/** Stable panel identifier for Hoshiori's native Subject Workspace. */
export const HOSHIORI_WORKSPACE_PANEL_ID = 'xingyao' as MainPanelId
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
  const returnToChat = () => { ctx.get('layout')?.selectPanel(null) }
  const openSchedules = () => {
    if (scheduleAvailable.getSnapshot()) ctx.get('layout')?.selectPanel(SCHEDULE_PANEL_ID)
  }
  if (desktop) {
    ctx.slots.inject('shell.header', function* () {
      const theme = ctx.get('theme')
      const layout = ctx.get('layout')
      const resolveScheme = (): 'dark' | undefined => {
        const inSpace = layout === undefined || layout.panelInfo.getSnapshot().activePanelId === HOSHIORI_WORKSPACE_PANEL_ID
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
          openHome, returnToChat, openSchedules,
          homePanel: HOSHIORI_WORKSPACE_PANEL_ID,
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
        hooks: { scheduleAvailable },
      }),
    }, XingyaoSpacePage)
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

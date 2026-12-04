/**
 * Dedicated Hoshiori Subject Workspace registration module.
 * Isolated from General Settings chrome so the workspace can be extracted
 * cleanly into a standalone package while remaining a first-class top-level
 * main panel (`id: 'xingyao'`) in Hoshiori's App Shell.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SettingsKey } from '../locales.ts'
import { createSpaceStore } from './space-store.ts'
import { DesktopWorkspaceBar, type DesktopWorkspaceInjected } from './DesktopWorkspaceBar.tsx'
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
  t: (key: SettingsKey) => string,
  localeNamespace: 'settings',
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
}

/**
 * Dedicated Hoshiori Subject Workspace registration module.
 * Isolated from General Settings chrome so the workspace can be extracted
 * cleanly into a standalone package while remaining a first-class top-level
 * main panel (`id: 'xingyao'`) in Hoshiori's App Shell.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SettingsKey } from '../locales.ts'
import {
  XingyaoPanelIcon,
  XingyaoSpacePage,
  type XingyaoSpaceInjected,
} from './XingyaoSpacePage.tsx'

/** Stable panel identifier for Hoshiori's native Subject Workspace. */
export const HOSHIORI_WORKSPACE_PANEL_ID = 'xingyao' as MainPanelId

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
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: HOSHIORI_WORKSPACE_PANEL_ID,
    locale: localeNamespace,
    inject: (): XingyaoSpaceInjected => ({
      returnToChat: () => { ctx.get('layout')?.selectPanel(null) },
    }),
  }, XingyaoSpacePage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: HOSHIORI_WORKSPACE_PANEL_ID,
    order: -10,
    label: () => t('xingyao.nav'),
    locale: localeNamespace,
  }, XingyaoPanelIcon))
}

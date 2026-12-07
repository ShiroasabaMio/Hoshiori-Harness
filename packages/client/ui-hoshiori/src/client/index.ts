/**
 * Standalone Hoshiori product UI plugin, browser half:
 * owns Xingyao Space, unified memory UI, QQ OneBot channels, protocol bridge manager,
 * meme packs, and runtime diagnostics without coupling to `ui-settings-general`.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import {
  CommunicationChannelsIcon,
  CommunicationChannelsSection,
  type CommunicationChannelsSectionProps,
} from './channels/CommunicationChannelsSection.tsx'
import {
  XingyaoSpacePage,
  type XingyaoSpacePageProps,
} from './xingyao/XingyaoSpacePage.tsx'
import {
  HoshioriControlCenterPage,
  type HoshioriControlCenterPageProps,
} from './settings/HoshioriControlCenterPage.tsx'
import { HoshioriBrandMark, HoshioriBrandName, ModelProbeSettings, VideoSettings, WebSearchSettings } from './SettingsSlots.tsx'
import { HOSHIORI_SETTINGS_PANEL_ID, registerHoshioriWorkspace } from './xingyao/register-hoshiori-workspace.ts'
import { de, en, es, fr, ja, pt, ru, zh, type HoshioriKey } from './locales.ts'

export type { CommunicationChannelsSectionProps }
export { CommunicationChannelsSection }
export type { XingyaoSpacePageProps }
export { XingyaoSpacePage }
export type { HoshioriControlCenterPageProps }
export { HoshioriControlCenterPage, HOSHIORI_SETTINGS_PANEL_ID }
export type { HoshioriKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Hoshiori product workspace, channels, memory, memes, and diagnostics copy. */
    hoshiori: HoshioriKey
  }
  interface SlotMap {
    /** Read-only task summary in the Hoshiori Operations home. */
    'hoshiori.operations.schedule': { kind: 'single'; scope: 'root' }
    /**
     * P4 Cognitive Architecture extensibility slot: declarative subject-level
     * status chips (identity, emotion, attention, memory activity, channels)
     * rendered inside Hoshiori's native shell without hardcoding cognitive models.
     */
    'hoshiori.status.cognitive': { kind: 'list'; scope: 'root' }
    /**
     * P4 Cognitive Architecture extensibility slot: declarative cognitive module
     * panels (e.g. Phase 2 Emotion / Knowledge, Phase 3 Decision / Workers)
     * mounted into Hoshiori's native Subject Workspace.
     */
    'hoshiori.workspace.module': { kind: 'list'; scope: 'root' }
  }
}

const NS = 'hoshiori'

/** Required client services for Hoshiori's workspace and channel settings slots. */
export const inject = ['slots', 'locale']

/**
 * Register Hoshiori dictionaries, Communication Channels settings section,
 * and Xingyao Space top-level workspace.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-hoshiori: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'communication-channels',
    order: 35,
    label: () => t('channels.nav'),
    locale: NS,
  }, CommunicationChannelsSection))

  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'communication-channels',
    locale: NS,
  }, CommunicationChannelsIcon))

  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({
    name: 'sidebar.brand.mark',
  }, HoshioriBrandMark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({
    name: 'sidebar.brand.name',
    locale: NS,
  }, HoshioriBrandName))
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer',
    id: 'hoshiori-api-probe',
    locale: NS,
  }, ModelProbeSettings))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'hoshiori-web-search',
    order: 36,
    label: () => t('space.webSearchSettings'),
    locale: NS,
  }, WebSearchSettings))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'hoshiori-video',
    order: 37,
    label: () => t('space.videoSettings'),
    locale: NS,
  }, VideoSettings))

  registerHoshioriWorkspace(ctx, t, NS)
}

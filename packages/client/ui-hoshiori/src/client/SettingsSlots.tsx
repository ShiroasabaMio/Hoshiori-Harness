/** Hoshiori contributions to the shared sidebar and settings pages. */
import { useState } from 'react'
import { HoshioriEmblem } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createOneBotApiClient } from './channels/onebot-api.ts'
import { DiagnosticsPanel } from './xingyao/DiagnosticsPanel.tsx'
import { VideoSettingsPanel } from './xingyao/VideoSettingsPanel.tsx'
import { WebSearchSettingsPanel } from './xingyao/WebSearchSettingsPanel.tsx'
import { createXingyaoApiClient } from './xingyao/xingyao-api.ts'
import css from './xingyao/XingyaoSpace.module.css'

declare const HOSHIORI_PRODUCT_VERSION: string

/** @param props - Sidebar mark size. */
export function HoshioriBrandMark({ size }: PropsRuntime<'sidebar.brand.mark'>) {
  return <HoshioriEmblem size={size} />
}

/** @param props - Hoshiori branding locale. */
export function HoshioriBrandName({ t }: PropsLocale<'hoshiori'>) {
  const version = typeof HOSHIORI_PRODUCT_VERSION === 'string' ? HOSHIORI_PRODUCT_VERSION : null
  return (
    <span className={css.sidebarProductBrand}>
      <span>{t('space.brand')}</span>
      {version !== null && <code className={css.sidebarProductVersion}>{version}</code>}
    </span>
  )
}

/** @param props - Hoshiori diagnostics locale. */
export function ModelProbeSettings({ t }: PropsLocale<'hoshiori'>) {
  const [xingyaoApi] = useState(() => createXingyaoApiClient())
  const [onebotApi] = useState(() => createOneBotApiClient())
  return <DiagnosticsPanel t={t} xingyaoApi={xingyaoApi} onebotApi={onebotApi} probeOnly />
}

/** @param props - Hoshiori locale for the shared search configuration. */
export function WebSearchSettings({ t }: PropsLocale<'hoshiori'>) {
  return <WebSearchSettingsPanel t={t} />
}

/** @param props - Hoshiori locale for the standalone video understanding configuration. */
export function VideoSettings({ t }: PropsLocale<'hoshiori'>) {
  return <VideoSettingsPanel t={t} />
}

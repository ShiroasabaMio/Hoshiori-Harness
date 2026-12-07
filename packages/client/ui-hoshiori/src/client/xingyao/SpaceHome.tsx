/** Swiss-grid Hoshiori Home (Living Day & Operations Night) and shared Core readout. */
import { useState } from 'react'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RuntimeState } from '../channels/onebot-api.ts'
import type { HoshioriKey } from '../locales.ts'
import { BrandWordmark } from './BrandWordmark.tsx'
import { PortraitStage } from './PortraitStage.tsx'
import type { MemorySubTabId, XingyaoTabId } from './space-store.ts'
import type { XingyaoStatus } from './xingyao-api.ts'
import css from './XingyaoSpace.module.css'

export type HomeProps = PropsLocale<'hoshiori'> & PropsRenderSlots<'hoshiori.operations.schedule'> & {
  readonly desktop: boolean
  readonly core: XingyaoStatus | null
  readonly coreError: boolean
  readonly loading: boolean
  readonly name: string
  readonly sessionTitle: string | undefined
  readonly memoryExcerpt: string | undefined
  readonly channel: RuntimeState | undefined
  readonly channelEnabled: boolean
  readonly channelToggling: boolean
  readonly channelRestartRequired: boolean
  readonly channelRecentError: string | null
  readonly onToggleChannel?: ((enabled: boolean) => void) | undefined
  readonly scheduleAvailable: boolean
  readonly selectTab: (tab: XingyaoTabId, memorySubTab?: MemorySubTabId) => void
  readonly openControlCenter?: ((page?: import('../settings/control-center-types.ts').ControlCenterPageId) => void) | undefined
  readonly returnToChat: () => void
  readonly openSchedules: () => void
}

const channelLabels: Record<RuntimeState, HoshioriKey> = {
  connected: 'space.connected',
  disabled: 'space.disabled',
  listening: 'space.listening',
  error: 'space.error',
}

const dialogueKeys: readonly HoshioriKey[] = [
  'space.dialogueLine1',
  'space.dialogueLine2',
  'space.dialogueLine3',
]

/** @param props - Latest Core snapshot and channel state. */
export function CoreReadout({ t, core, loading, channel, compact = false, onOpenDiagnostics }: PropsLocale<'hoshiori'> & {
  core: XingyaoStatus | null
  loading: boolean
  channel: RuntimeState | undefined
  compact?: boolean
  onOpenDiagnostics?: () => void
}) {
  const current = loading ? null : core
  const fallback = t(loading ? 'space.loading' : 'space.unavailable')
  const coreOk = current !== null
  const qqState = channel ?? 'disabled'
  const hasAnomaly = !loading && (!coreOk || qqState === 'error')
  return (
    <div className={css.readoutWrap}>
      <div className={css.healthStrip} aria-label={t('space.healthPulse')}>
        <div className={css.healthNode}>
          <span className={css.healthDot} data-state={coreOk ? 'ok' : loading ? 'warn' : 'err'} />
          <span>{t(coreOk ? 'space.coreOnline' : loading ? 'space.coreChecking' : 'space.coreOffline')}</span>
        </div>
        <div className={css.healthNode}>
          <span
            className={css.healthDot}
            data-state={qqState === 'connected' ? 'ok' : qqState === 'listening' ? 'warn' : qqState === 'error' ? 'err' : 'idle'}
          />
          <span>QQ</span>
          <span>{channel === undefined || loading ? fallback : t(channelLabels[channel])}</span>
        </div>
        <div className={css.healthNode}>
          <span className={css.healthDot} data-state={coreOk && current.modules.length > 0 ? 'ok' : 'idle'} />
          <span>{current ? t('space.modulesMounted', { count: current.modules.length }) : fallback}</span>
        </div>
        {compact && current !== null && (
          <div className={css.healthNode}>
            <span>{t('space.revisionValue', { revision: current.identityRevision })}</span>
          </div>
        )}
        {compact && hasAnomaly && onOpenDiagnostics !== undefined && (
          <button type="button" className={css.healthDiagAction} onClick={onOpenDiagnostics}>
            {t('space.openDiagnostics')} <span aria-hidden="true">↗</span>
          </button>
        )}
      </div>
      {(!compact || hasAnomaly) && (
        <dl className={css.telemetry}>
          <div><dt>{t('space.revision')}</dt><dd>{current ? t('space.revisionValue', { revision: current.identityRevision }) : fallback}</dd></div>
          <div><dt>{t('space.mounted')}</dt><dd>{current?.modules.length ?? fallback}</dd></div>
          <div><dt>{t('space.relationCount')}</dt><dd>{current?.relationCount ?? fallback}</dd></div>
          <div><dt>{t('space.onebot')}</dt><dd>{channel === undefined || loading ? fallback : t(channelLabels[channel])}</dd></div>
        </dl>
      )}
    </div>
  )
}

function EditorialSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  readonly checked: boolean
  readonly disabled: boolean
  readonly label: string
  readonly onToggle: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      className={css.homeSwitch}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => { onToggle(!checked) }}
    />
  )
}

function HomeDialogueBar({
  t,
  name,
  channelEnabled,
  channelToggling,
  loading,
  onToggleChannel,
}: PropsLocale<'hoshiori'> & {
  readonly name: string
  readonly channelEnabled: boolean
  readonly channelToggling: boolean
  readonly loading: boolean
  readonly onToggleChannel?: ((enabled: boolean) => void) | undefined
}) {
  const [lineIndex, setLineIndex] = useState(0)
  const customName = name.trim() !== '' && name !== t('space.defaultName')

  return (
    <footer className={css.homeDialogue}>
      <span className={css.homeSpeaker} lang="ja-Latn">
        HOSHIYO{customName ? ` · ${name}` : ''}
      </span>
      <span className={css.homeQuote} aria-live="polite">
        {t(dialogueKeys[lineIndex] ?? 'space.dialogueLine1')}
      </span>
      <button
        type="button"
        className={css.homeDialogueNext}
        onClick={() => { setLineIndex(idx => (idx + 1) % dialogueKeys.length) }}
      >
        {t('space.dialogueNext')} <span aria-hidden="true">↻</span>
      </button>
      {onToggleChannel !== undefined && (
        <div className={css.homeFooterSwitch}>
          <span>QQ</span>
          <EditorialSwitch
            checked={channelEnabled}
            disabled={channelToggling || loading}
            label={t('space.qqFooterLabel')}
            onToggle={onToggleChannel}
          />
        </div>
      )}
    </footer>
  )
}

function resolveQqStatusText(
  t: PropsLocale<'hoshiori'>['t'],
  channelToggling: boolean,
  channelRestartRequired: boolean,
  channelEnabled: boolean,
): string {
  if (channelToggling) return t('space.qqMasterToggling')
  if (channelRestartRequired) return t('space.qqStatePendingRestart')
  return t(channelEnabled ? 'space.qqStateOn' : 'space.qqStateOff')
}

function HomeInlineNotice({
  t,
  channelRestartRequired,
  channel,
  channelRecentError,
  onOpenChannels,
}: PropsLocale<'hoshiori'> & {
  readonly channelRestartRequired: boolean
  readonly channel: RuntimeState | undefined
  readonly channelRecentError: string | null
  readonly onOpenChannels: () => void
}) {
  if (!channelRestartRequired && channel !== 'error') return null
  const message = channel === 'error'
    ? (channelRecentError ? `${t('space.qqNoticeError')} (${channelRecentError})` : t('space.qqNoticeError'))
    : t('space.qqNoticeRestart')
  return (
    <div className={css.homeNotice} role="status">
      <span>{message}</span>
      <button type="button" className={css.homeNoticeBtn} onClick={onOpenChannels}>
        {t('space.qqNoticeAction')}
      </button>
    </div>
  )
}

/** @param props - Live status and navigation for the Starlight Day companion stage. */
export function LivingHome({
  t, desktop, core, coreError, loading, name, sessionTitle, memoryExcerpt,
  channel, channelEnabled, channelToggling, channelRestartRequired, channelRecentError,
  onToggleChannel, scheduleAvailable, selectTab, openControlCenter, returnToChat, openSchedules,
}: HomeProps) {
  const statusTone = coreError ? 'error' : core && !loading ? 'connected' : 'waiting'
  const statusLabel = t(coreError ? 'space.unavailable' : core && !loading ? 'space.online' : 'space.loading')
  const customName = name.trim() !== '' && name !== t('space.defaultName')

  return (
    <section className={css.homeShell} aria-label={t('space.livingTitle')}>
      <div className={css.homeScene}>
        <div className={css.homeIntro}>
          <header className={css.homeIdentity}>
            <div className={css.identityKicker}>
              <span>{t('space.identityKicker')}</span>
              {customName && <span className={css.identitySubjectTag}>{name}</span>}
            </div>
            <BrandWordmark label={t('space.wordmarkLabel')} />
            <span className={css.nameRoman} lang="ja-Latn">HOSHIORI</span>
          </header>

          <article className={css.homeLead}>
            <div className={css.homeLeadTop}>
              <span className={css.homeEyebrow}>
                <span aria-hidden="true">01 / </span>
                <span>{t('space.leadSectionChat')}</span>
              </span>
              <span className={css.homeStatus} data-state={statusTone}>{statusLabel}</span>
            </div>
            <h2 className={css.homeLeadTitle}>
              {sessionTitle ?? t('space.leadTitleChat')}
            </h2>
            <p className={css.homeLeadDesc}>
              {sessionTitle !== undefined
                ? `${t('space.currentSession')} · ${t('space.leadDescChat')}`
                : t('space.leadDescChat')}
            </p>
            <button type="button" className={css.homeAction} onClick={returnToChat}>
              <span>{t(sessionTitle === undefined ? 'space.chat' : 'space.resumeChat')}</span>
              <span className={css.homeActionArrow} aria-hidden="true">↗</span>
            </button>
            <HomeInlineNotice
              t={t}
              channelRestartRequired={channelRestartRequired}
              channel={channel}
              channelRecentError={channelRecentError}
              onOpenChannels={() => { selectTab('channels') }}
            />
          </article>
        </div>

        <PortraitStage t={t} active />

        <div className={css.homeLower}>
          <article className={css.homeExcerpt}>
            <div className={css.homeExcerptTop}>
              <h3>{t('space.excerptTitle')}</h3>
              <button type="button" className={css.homeQuiet} onClick={() => { selectTab('memory', 'vault') }}>
                {t('space.excerptAction')} <span aria-hidden="true">↗</span>
              </button>
            </div>
            <blockquote className={css.homeExcerptQuote}>
              {memoryExcerpt ?? t('space.excerptFallback')}
            </blockquote>
          </article>

          <div className={css.homeQq}>
            <strong>{t('space.qqTitle')}</strong>
            {onToggleChannel !== undefined && (
              <EditorialSwitch
                checked={channelEnabled}
                disabled={channelToggling || loading}
                label={t('space.qqMasterSwitch')}
                onToggle={onToggleChannel}
              />
            )}
            <p className={css.homeQqState}>
              {resolveQqStatusText(t, channelToggling, channelRestartRequired, channelEnabled)}
            </p>
          </div>

          <nav className={css.homeShortcuts} aria-label={t('space.shortcutsAria')}>
            <button type="button" className={css.homeShortcutBtn} onClick={() => { selectTab('channels') }}>
              <span>{t('space.shortcutChannels')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
            <button type="button" className={css.homeShortcutBtn} onClick={() => { selectTab('memory', 'settings') }}>
              <span>{t('space.shortcutMemorySettings')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
            <button type="button" className={css.homeShortcutBtn} onClick={() => { selectTab('diagnostics') }}>
              <span>{t('space.shortcutDiagnostics')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
          </nav>

          {desktop && (
            <nav className={css.homeDesktopRail} aria-label={t('space.navigation')}>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('identity') }}>
                {t('space.identity')}
              </button>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('memory', 'vault') }}>
                {t('space.memory')}
              </button>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('relations') }}>
                {t('space.relations')}
              </button>
              {scheduleAvailable && (
                <button type="button" className={css.homeRailLink} onClick={openSchedules}>
                  {t('space.schedules')}
                </button>
              )}
              {openControlCenter !== undefined && (
                <button type="button" className={css.homeRailLink} onClick={() => { openControlCenter('home') }}>
                  {t('settings.nav')}
                </button>
              )}
            </nav>
          )}
        </div>
      </div>

      <HomeDialogueBar
        t={t}
        name={name}
        channelEnabled={channelEnabled}
        channelToggling={channelToggling}
        loading={loading}
        onToggleChannel={onToggleChannel}
      />
    </section>
  )
}

/** @param props - Live status and permission-aware navigation for the Starlight Night operations stage. */
export function OperationsHome({
  t, desktop, core, coreError, loading, name, channel, channelEnabled, channelToggling,
  channelRestartRequired, channelRecentError, onToggleChannel,
  sessionTitle, scheduleAvailable, selectTab, openControlCenter, returnToChat, openSchedules, renderSlot,
}: HomeProps) {
  const available = !loading && !coreError ? core : null
  const statusTone = coreError ? 'error' : available ? 'connected' : 'waiting'
  const statusLabel = available ? t('space.online') : t(loading ? 'space.loading' : 'space.unavailable')

  return (
    <section className={css.homeShell} aria-label={t('space.opsTitle')}>
      <div className={css.homeScene}>
        <div className={css.homeIntro}>
          <header className={css.homeIdentity}>
            <div className={css.identityKicker}>
              <span>{t('space.opsTitle')}</span>
              <span className={css.identitySubjectTag}>{name}</span>
            </div>
            <BrandWordmark label={t('space.wordmarkLabel')} />
            <span className={css.nameRoman} lang="ja-Latn">HOSHIORI</span>
          </header>

          <article className={css.homeLead}>
            <div className={css.homeLeadTop}>
              <span className={css.homeEyebrow}>
                <span aria-hidden="true">01 / </span>
                <span>{t('space.leadSectionSchedule')}</span>
              </span>
              <span className={css.homeStatus} data-state={statusTone}>{statusLabel}</span>
            </div>

            {renderSlot('hoshiori.operations.schedule', {}, {
              fallback: (
                <>
                  <h2 className={css.homeLeadTitle}>{t('space.leadTitleOps')}</h2>
                  <p className={css.homeLeadDesc}>{t('space.leadDescOps')}</p>
                  {scheduleAvailable && (
                    <button type="button" className={css.homeAction} onClick={openSchedules}>
                      <span>{t('space.schedules')}</span>
                      <span className={css.homeActionArrow} aria-hidden="true">↗</span>
                    </button>
                  )}
                </>
              ),
            })}

            <HomeInlineNotice
              t={t}
              channelRestartRequired={channelRestartRequired}
              channel={channel}
              channelRecentError={channelRecentError}
              onOpenChannels={() => { selectTab('channels') }}
            />
          </article>
        </div>

        <PortraitStage t={t} active />

        <div className={css.homeLower}>
          <section className={css.homeOpsReadout} aria-label={t('space.runtime')}>
            <CoreReadout
              t={t}
              core={available}
              loading={loading}
              channel={channel}
              compact
              onOpenDiagnostics={() => { selectTab('diagnostics') }}
            />
          </section>

          <div className={css.homeQq}>
            <strong>{t('space.qqTitle')}</strong>
            {onToggleChannel !== undefined && (
              <EditorialSwitch
                checked={channelEnabled}
                disabled={channelToggling || loading}
                label={t('space.qqMasterSwitch')}
                onToggle={onToggleChannel}
              />
            )}
            <p className={css.homeQqState}>
              {resolveQqStatusText(t, channelToggling, channelRestartRequired, channelEnabled)}
            </p>
          </div>

          <nav className={css.homeShortcuts} aria-label={t('space.shortcutsAria')}>
            <button type="button" className={css.homeShortcutBtn} onClick={returnToChat}>
              <span>{t(sessionTitle === undefined ? 'space.chat' : 'space.resumeChat')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
            <button type="button" className={css.homeShortcutBtn} onClick={() => { selectTab('channels') }}>
              <span>{t('space.shortcutChannels')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
            <button type="button" className={css.homeShortcutBtn} onClick={() => { selectTab('diagnostics') }}>
              <span>{t('space.shortcutDiagnostics')}</span>
              <span className={css.homeShortcutArrow} aria-hidden="true">↗</span>
            </button>
          </nav>

          {desktop && (
            <nav className={css.homeDesktopRail} aria-label={t('space.navigation')}>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('identity') }}>
                {t('space.identity')}
              </button>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('memory', 'vault') }}>
                {t('space.memory')}
              </button>
              <button type="button" className={css.homeRailLink} onClick={() => { selectTab('relations') }}>
                {t('space.relations')}
              </button>
              {openControlCenter !== undefined && (
                <button type="button" className={css.homeRailLink} onClick={() => { openControlCenter('home') }}>
                  {t('settings.nav')}
                </button>
              )}
            </nav>
          )}
        </div>
      </div>

      <HomeDialogueBar
        t={t}
        name={name}
        channelEnabled={channelEnabled}
        channelToggling={channelToggling}
        loading={loading}
        onToggleChannel={onToggleChannel}
      />
    </section>
  )
}

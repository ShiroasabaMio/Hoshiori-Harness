/** The portrait stage and control console share the same Core data. */
import { HoshioriEmblem, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RuntimeState } from '../channels/onebot-api.ts'
import type { SettingsKey } from '../locales.ts'
import type { XingyaoTabId } from './space-store.ts'
import type { XingyaoStatus } from './xingyao-api.ts'
import css from './XingyaoSpace.module.css'

type HomeProps = PropsLocale<'settings'> & PropsRenderSlots<'hoshiori.operations.schedule'> & {
  desktop: boolean
  core: XingyaoStatus | null
  coreError: boolean
  loading: boolean
  name: string
  sessionTitle: string | undefined
  channel: RuntimeState | undefined
  channelEnabled: boolean
  channelToggling: boolean
  onToggleChannel?: ((enabled: boolean) => void) | undefined
  scheduleAvailable: boolean
  selectTab: (tab: XingyaoTabId) => void
  returnToChat: () => void
  openSchedules: () => void
}

const channelLabels: Record<RuntimeState, SettingsKey> = {
  connected: 'space.connected',
  disabled: 'space.disabled',
  listening: 'space.listening',
  error: 'space.error',
}

/** @param props - Latest Core snapshot and channel state. */
export function CoreReadout({ t, core, loading, channel, compact = false, onOpenDiagnostics }: PropsLocale<'settings'> & {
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
          <span className={css.healthDot} data-state={qqState === 'connected' ? 'ok' : qqState === 'listening' ? 'warn' : qqState === 'error' ? 'err' : 'idle'} />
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
            {t('space.openDiagnostics')} →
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

function Entry({ label, hint, onClick }: { label: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" className={css.entry} onClick={onClick}>
      <span>
        <span className={css.entryName}>{label}</span>
        <span className={css.entryHint}>{hint}</span>
      </span>
      <span className={css.entryArrow} aria-hidden="true">→</span>
    </button>
  )
}

/** @param props - Live status and navigation for the companion stage. */
export function LivingHome({
  t, desktop, core, coreError, loading, name, sessionTitle, channelEnabled, channelToggling, onToggleChannel,
  scheduleAvailable, selectTab, returnToChat, openSchedules,
}: HomeProps) {
  return (
    <section className={css.livingHome} aria-label={t('space.livingTitle')}>
      <div className={css.livingStage}>
        <div className={css.livingSubject}>
          <div className={css.livingLabel}><HoshioriEmblem size={19} /> {t('space.livingTitle')}</div>
          <h1 className={css.livingTitle}>{name}</h1>
        </div>
        <div className={css.portraitStage} aria-hidden="true">
          <svg className={css.portraitOrnament} viewBox="0 0 460 390" fill="none">
            {/* Subtle orbital arcs behind Xingyao */}
            <circle cx="212" cy="198" r="146" className={css.ornamentOrbit} />
            <circle cx="212" cy="198" r="168" className={css.ornamentOrbitDashed} />
            {/* Parallel slash accent echoing the living stage diagonal */}
            <line x1="336" y1="22" x2="278" y2="112" className={css.ornamentAccentLine} />
            <line x1="350" y1="30" x2="320" y2="76" className={css.ornamentHairline} />
            {/* Top-left registration bracket & ticks */}
            <path d="M22 44V26H40" className={css.ornamentBracket} />
            <line x1="48" y1="26" x2="86" y2="26" className={css.ornamentHairline} />
            <line x1="22" y1="54" x2="22" y2="74" className={css.ornamentHairline} />
            {/* Bottom-right registration bracket */}
            <path d="M398 318V336H380" className={css.ornamentBracket} />
            <line x1="338" y1="336" x2="372" y2="336" className={css.ornamentHairline} />
            {/* Four-point star coordinate marks echoing Xingyao's hairpin */}
            <path d="M348 92L351.2 100.8L360 104L351.2 107.2L348 116L344.8 107.2L336 104L344.8 100.8Z" className={css.ornamentStar} />
            <path d="M56 146L57.8 151.2L63 153L57.8 154.8L56 160L54.2 154.8L49 153L54.2 151.2Z" className={css.ornamentStarSoft} />
            {/* Floating pixel-square clusters echoing the bottom pixel dissolve */}
            <rect x="28" y="216" width="8" height="8" className={css.ornamentPixelStrong} />
            <rect x="40" y="216" width="8" height="8" className={css.ornamentPixelSoft} />
            <rect x="28" y="228" width="8" height="8" className={css.ornamentPixelSoft} />
            <rect x="16" y="240" width="6" height="6" className={css.ornamentPixelMuted} />
            <rect x="374" y="226" width="9" height="9" className={css.ornamentPixelStrong} />
            <rect x="387" y="214" width="7" height="7" className={css.ornamentPixelSoft} />
            <rect x="387" y="239" width="7" height="7" className={css.ornamentPixelMuted} />
            <rect x="362" y="239" width="7" height="7" className={css.ornamentPixelSoft} />
            {/* Minimal technical crosshair & index tag */}
            <path d="M388 154H398M393 149V159" className={css.ornamentCross} />
            <path d="M32 308H42M37 303V313" className={css.ornamentCross} />
            <text x="52" y="34" className={css.ornamentCode}>XY // 01</text>
            <text x="322" y="352" className={css.ornamentCode}>STAR-WEAVE</text>
          </svg>
          <div className={css.portraitArtwork} />
        </div>
        <div className={css.livingCopy}>
          <div className={css.livingPrimaryGroup}>
            {sessionTitle === undefined && <p className={css.greeting}>{t('space.greeting')}</p>}
            {sessionTitle !== undefined && (
              <p className={css.currentSession}>
                <span>{t('space.currentSession')}</span>
                <strong>{sessionTitle}</strong>
              </p>
            )}
            <button type="button" className={css.primaryAction} onClick={returnToChat}>
              <span>{t(sessionTitle === undefined ? 'space.chat' : 'space.resumeChat')}</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
        <div className={css.livingEntries}>
          <Entry label={t('space.identity')} hint={t('space.profileHint')} onClick={() => { selectTab('identity') }} />
          <Entry label={t('space.memory')} hint={t('space.memoryHint')} onClick={() => { selectTab('memory') }} />
          <Entry label={t('space.relations')} hint={t('space.relationsHint')} onClick={() => { selectTab('relations') }} />
        </div>
        <div className={css.stageStatusRow}>
          <div className={css.stageStatus} data-state={coreError ? 'error' : core && !loading ? 'connected' : 'waiting'}>
            {t(coreError ? 'space.unavailable' : core && !loading ? 'space.online' : 'space.loading')}
          </div>
          {onToggleChannel !== undefined && (
            <div className={css.qqMasterSwitch}>
              <Switch
                checked={channelEnabled}
                disabled={channelToggling || loading}
                label={t('space.qqMasterSwitch')}
                onChange={(checked) => { onToggleChannel(checked) }}
              />
              <span className={css.qqMasterMeta}>
                <strong>{t('space.qqMasterSwitch')}</strong>
                <span>{t(channelToggling ? 'space.qqMasterToggling' : channelEnabled ? 'space.qqMasterOn' : 'space.qqMasterOff')}</span>
              </span>
            </div>
          )}
        </div>
      </div>
      {desktop && <nav className={css.sceneLinks} aria-label={t('space.navigation')}>
        {scheduleAvailable && <button className={css.sceneLink} type="button" onClick={openSchedules}>{t('space.schedules')}</button>}
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('channels') }}>{t('space.channels')}</button>
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('diagnostics') }}>{t('space.diagnostics')}</button>
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('modules') }}>{t('space.modules')}</button>
      </nav>}
    </section>
  )
}

/** @param props - Live status and permission-aware navigation for the operations console. */
export function OperationsHome({
  t, desktop, core, coreError, loading, name, channel, channelEnabled, channelToggling, onToggleChannel,
  sessionTitle, scheduleAvailable, selectTab, returnToChat, openSchedules, renderSlot,
}: HomeProps) {
  const available = !loading && !coreError ? core : null
  const emptyValue = t(loading ? 'space.loading' : 'space.unavailable')

  return (
    <section className={css.operationsHome}>
      <header className={css.consoleHeader}>
        <div>
          <div className={css.consoleSubject}><HoshioriEmblem size={18} /> {name}</div>
          <h1>{t('space.opsTitle')}</h1>
        </div>
        <div className={css.consoleHeaderRight}>
          {onToggleChannel !== undefined && (
            <div className={css.qqMasterSwitch}>
              <Switch
                checked={channelEnabled}
                disabled={channelToggling || loading}
                label={t('space.qqMasterSwitch')}
                onChange={(checked) => { onToggleChannel(checked) }}
              />
              <span className={css.qqMasterMeta}>
                <strong>{t('space.qqMasterSwitch')}</strong>
                <span>{t(channelToggling ? 'space.qqMasterToggling' : channelEnabled ? 'space.qqMasterOn' : 'space.qqMasterOff')}</span>
              </span>
            </div>
          )}
          <span className={css.stageStatus} data-state={coreError ? 'error' : available ? 'connected' : 'waiting'}>
            {available ? t('space.online') : emptyValue}
          </span>
        </div>
      </header>
      <div className={css.consoleGrid}>
        {renderSlot('hoshiori.operations.schedule', {}, {
          fallback: scheduleAvailable
            ? <Entry label={t('space.schedules')} hint={t('space.scheduleHint')} onClick={openSchedules} />
            : null,
        })}
        <section className={css.consoleConversation}>
          <Entry label={t(sessionTitle === undefined ? 'space.chat' : 'space.resumeChat')}
            hint={sessionTitle ?? t('space.chatHint')} onClick={returnToChat} />
          <Entry label={t('space.channels')} hint={t('space.channelHint')} onClick={() => { selectTab('channels') }} />
          <Entry label={t('space.diagnostics')} hint={t('space.diagnosticsShortHint')} onClick={() => { selectTab('diagnostics') }} />
          <Entry label={t('space.modules')} hint={t('space.moduleHint')} onClick={() => { selectTab('modules') }} />
        </section>
      </div>
      <section className={css.consoleStatus} aria-label={t('space.runtime')}>
        <CoreReadout
          t={t}
          core={available}
          loading={loading}
          channel={channel}
          compact
          onOpenDiagnostics={() => { selectTab('diagnostics') }}
        />
      </section>
      {desktop && <nav className={css.sceneLinks} aria-label={t('space.navigation')}>
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('identity') }}>{t('space.identity')}</button>
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('memory') }}>{t('space.memory')}</button>
        <button className={css.sceneLink} type="button" onClick={() => { selectTab('relations') }}>{t('space.relations')}</button>
      </nav>}
    </section>
  )
}

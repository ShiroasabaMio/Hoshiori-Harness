/** Window-wide navigation shared by the Xingyao workspace, Conversation, and Schedule. */
import { HoshioriEmblem } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { createSpaceStore, MemorySubTabId, SpaceMode, XingyaoTabId } from './space-store.ts'
import css from './XingyaoSpace.module.css'

/** Actions that navigate the desktop window without modifying the active Session. */
export interface DesktopWorkspaceInjected {
  openHome: () => void
  returnToChat: () => void
  openSchedules: () => void
  homePanel: MainPanelId
  schedulePanel: MainPanelId
  hooks: { scheduleAvailable: HostObservable<boolean> }
}

type DesktopWorkspaceProps = PropsRuntime<'shell.header'> & PropsLocale<'hoshiori'>
  & PropsStore<ReturnType<typeof createSpaceStore>> & InjectFace<DesktopWorkspaceInjected>

/** @param props - Mode controls with a locale and one transient selection. */
export function SpaceModeSwitch({ mode, setMode, t }: PropsLocale<'hoshiori'> & {
  mode: SpaceMode
  setMode: (mode: SpaceMode) => void
}) {
  return (
    <div className={css.modeSwitch} role="group" aria-label={t('space.modes')}>
      <button type="button" aria-pressed={mode === 'living'} onClick={() => { setMode('living') }}>
        {t('space.living')}
      </button>
      <button type="button" aria-pressed={mode === 'operations'} onClick={() => { setMode('operations') }}>
        {t('space.operations')}
      </button>
    </div>
  )
}

/** @param props - Current route, mode, and authorized destination actions. */
export function DesktopWorkspaceBar({
  t, useStore, actions, usePanelInfo, useScheduleAvailable, homePanel, schedulePanel,
  openHome, returnToChat, openSchedules,
}: DesktopWorkspaceProps) {
  const mode = useStore(state => state.mode)
  const tab = useStore(state => state.tab)
  const panel = usePanelInfo(state => state.activePanelId)
  const hasSchedule = useScheduleAvailable(value => value)
  const overview = panel === homePanel && tab === 'overview'
  const openOverview = () => {
    actions.setTab('overview')
    if (panel !== homePanel) openHome()
  }
  const openSpaceTab = (nextTab: XingyaoTabId, memorySubTab?: MemorySubTabId) => {
    actions.setTab(nextTab)
    if (memorySubTab !== undefined) actions.setMemorySubTab(memorySubTab)
    if (panel !== homePanel) openHome()
  }
  const inSpaceDetail = panel === homePanel && !overview
  const selectMode = (next: SpaceMode) => {
    // C1: Mode switch only changes visual presentation, preserving the open view and any unsaved draft.
    actions.setMode(next)
  }

  return (
    <header className={css.desktopBar} data-hoshiori-shell={mode} data-overview={overview || undefined}>
      <div className={css.desktopIdentity} aria-hidden="true"><HoshioriEmblem size={21} /> {t('space.brand')}</div>
      <nav className={css.desktopDestinations} aria-label={t('space.desktopNav')}>
        <button type="button" className={css.desktopDestination}
          aria-current={overview ? 'page' : undefined} onClick={openOverview}>
          {t('space.desktopHome')}
        </button>
        {!overview && <button type="button" className={css.desktopDestination}
          aria-current={panel === null ? 'page' : undefined} onClick={returnToChat}>
          {t('space.desktopChat')}
        </button>}
        {/* C2: Only show space shortcuts while outside space detail tabs to avoid duplicate nav rows at 640px. */}
        {!overview && !inSpaceDetail && <button type="button" className={css.desktopDestination}
          onClick={() => { openSpaceTab('memory', 'settings') }}>
          {t('space.desktopMemorySettings')}
        </button>}
        {!overview && !inSpaceDetail && <button type="button" className={css.desktopDestination}
          onClick={() => { openSpaceTab('channels') }}>
          {t('space.desktopChannels')}
        </button>}
        {!overview && !inSpaceDetail && <button type="button" className={css.desktopDestination}
          onClick={() => { openSpaceTab('diagnostics') }}>
          {t('space.diagnostics')}
        </button>}
        {!overview && hasSchedule && <button type="button" className={css.desktopDestination}
          aria-current={panel === schedulePanel ? 'page' : undefined} onClick={openSchedules}>
          {t('space.schedules')}
        </button>}
      </nav>
      <SpaceModeSwitch t={t} mode={mode} setMode={selectMode} />
    </header>
  )
}

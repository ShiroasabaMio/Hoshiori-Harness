/** Viewing preferences for the mounted Hoshiori workspace. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

import type { ControlCenterPageId } from '../settings/control-center-types.ts'

/** The workspace's two layouts. */
export type SpaceMode = 'living' | 'operations'
/** A destination inside the Xingyao workspace. */
export type XingyaoTabId = 'overview' | 'identity' | 'memory' | 'relations' | 'channels' | 'memes' | 'diagnostics' | 'modules'
/** Active sub-tab inside the Memory view. */
export type MemorySubTabId = 'vault' | 'settings'

type State = {
  mode: SpaceMode
  tab: XingyaoTabId
  memorySubTab: MemorySubTabId
  settingsPage: ControlCenterPageId
}
type Actions = {
  setMode(draft: State, mode: SpaceMode): void
  setTab(draft: State, tab: XingyaoTabId): void
  setMemorySubTab(draft: State, subTab: MemorySubTabId): void
  setSettingsPage(draft: State, page: ControlCenterPageId): void
}

/** @returns A store that retains the chosen mode across panel navigation. */
export function createSpaceStore(): EngineStoreHandle<State, Actions> {
  return defineStore({
    init: (): State => ({ mode: 'living', tab: 'overview', memorySubTab: 'vault', settingsPage: 'home' }),
    actions: {
      setMode: (draft, mode) => { draft.mode = mode },
      setTab: (draft, tab) => { draft.tab = tab },
      setMemorySubTab: (draft, subTab) => { draft.memorySubTab = subTab },
      setSettingsPage: (draft, page) => { draft.settingsPage = page },
    },
  })
}

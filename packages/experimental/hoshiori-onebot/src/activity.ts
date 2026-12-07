/** Recent QQ handling and delivery metadata. Message contents stay in their owning conversation. */
export type ActivityState = 'received' | 'merged' | 'ignored' | 'generating' | 'no-reply'
  | 'confirmed' | 'failed' | 'uncertain' | 'partial'

/** A diagnostic row for one QQ input. */
export interface ActivityRow {
  key: string
  chat: string
  at: number
  state: ActivityState
  reason?: string
  route?: string
  sessionId?: string
}

/** Keep a bounded view of recent authorized QQ messages, independent of Session retention. */
export class OneBotActivity {
  private readonly rows = new Map<string, ActivityRow>()

  /**
   * Update a diagnostic row without retaining message text or credentials.
   * @param key - Platform message key within its QQ chat.
   * @param chat - Source chat identifier.
   * @param patch - Information available at the current stage.
   */
  update(key: string, chat: string, patch: Partial<Omit<ActivityRow, 'key' | 'chat' | 'at'>>): void {
    const row = this.rows.get(key) ?? { key, chat, at: Date.now(), state: 'received' as const }
    this.rows.set(key, { ...row, ...patch })
    if (this.rows.size > 200) {
      const oldest = this.rows.keys().next().value
      if (oldest !== undefined) this.rows.delete(oldest)
    }
  }

  /** @returns Rows in reverse order of receipt. */
  recent(): ActivityRow[] {
    return Array.from(this.rows.values()).reverse()
  }
}

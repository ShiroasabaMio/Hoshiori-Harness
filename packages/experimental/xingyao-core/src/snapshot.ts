/** Synchronous turn-local attribution and snapshot evaluation. */

import type { SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import type {
  CognitiveModule, ExternalIdentity, IdentityProfile, RelationRecord, SubjectSnapshot, TurnAttribution,
} from './types.ts'

type MessageId = SessionEventMap['user/message']['id']
type ResolveRelation = (identity: ExternalIdentity) => RelationRecord | undefined

const UNKNOWN: TurnAttribution = Object.freeze({ kind: 'unknown' })
const MAX_ATTRIBUTIONS = 2048

interface TurnState {
  turn: number
  pending: TurnAttribution[]
  source?: { attribution: TurnAttribution; relation: RelationRecord }
  unknown: boolean
  conflict: boolean
  snapshot?: SubjectSnapshot
}

/** Owns message attribution and the prompt snapshot for each active session turn. */
export class TurnSnapshotManager {
  private readonly messages = new Map<MessageId, { sessionId: SessionId; attribution: TurnAttribution }>()
  private readonly turns = new Map<SessionId, TurnState>()
  private readonly latestAttributions = new Map<SessionId, TurnAttribution>()

  /**
   * Register source evidence for a queued message.
   * @param sessionId - Session that owns the message.
   * @param messageId - Queued message identifier.
   * @param attribution - Source evidence.
   */
  record(sessionId: SessionId, messageId: MessageId, attribution: TurnAttribution): void {
    const source: TurnAttribution = attribution.kind === 'external'
      ? Object.freeze({
        kind: 'external',
        identity: Object.freeze({
          channel: attribution.identity.channel,
          accountId: attribution.identity.accountId,
          externalUserId: attribution.identity.externalUserId,
        }),
      })
      : UNKNOWN
    this.messages.delete(messageId)
    this.messages.set(messageId, { sessionId, attribution: source })
    if (source.kind === 'external') this.latestAttributions.set(sessionId, source)
    if (this.messages.size > MAX_ATTRIBUTIONS) {
      const oldest = this.messages.keys().next()
      if (!oldest.done) this.messages.delete(oldest.value)
    }
  }

  /**
   * Start a fresh turn with no source evidence.
   * @param sessionId - Session opening the turn.
   * @param turn - Durable turn number.
   */
  start(sessionId: SessionId, turn: number): void {
    this.turns.set(sessionId, { turn, pending: [], unknown: false, conflict: false })
  }

  /**
   * Add a claimed message's evidence to its active turn.
   * @param sessionId - Session that claimed the message.
   * @param turn - Turn making the claim.
   * @param messageId - Claimed message identifier.
   */
  claim(sessionId: SessionId, turn: number, messageId: MessageId): void {
    const state = this.turns.get(sessionId)
    if (state?.turn !== turn) return
    const entry = this.messages.get(messageId)
    state.pending.push(entry?.sessionId === sessionId ? entry.attribution : UNKNOWN)
  }

  private evaluateClaims(state: TurnState, resolveRelation: ResolveRelation): void {
    for (const attribution of state.pending) {
      const relation = attribution.kind === 'external' ? resolveRelation(attribution.identity) : undefined
      if (relation === undefined) {
        state.unknown = true
      } else if (state.source === undefined) {
        state.source = { attribution, relation }
      } else if (state.source.relation.relationId !== relation.relationId) {
        state.conflict = true
      }
    }
    state.pending.length = 0
  }

  /**
   * Evaluate a turn's prompt context once and reuse it for every refresh.
   * @param sessionId - Session whose prompt is being assembled.
   * @param identity - Current assistant identity.
   * @param resolveRelation - Synchronous external binding lookup.
   * @param modules - Modules in registration order.
   * @returns the frozen snapshot or undefined outside a turn.
   */
  resolveOrFreeze(
    sessionId: SessionId,
    identity: IdentityProfile,
    resolveRelation: ResolveRelation,
    modules: Iterable<CognitiveModule>,
  ): SubjectSnapshot | undefined {
    const state = this.turns.get(sessionId)
    if (state === undefined) return undefined
    if (state.snapshot !== undefined) return state.snapshot
    this.evaluateClaims(state, resolveRelation)
    const source = state.conflict || state.unknown ? undefined : state.source
    const attribution = source?.attribution ?? UNKNOWN
    const base: SubjectSnapshot = Object.freeze({
      sessionId,
      turn: state.turn,
      identity: Object.freeze({ ...identity }),
      attribution,
      relation: source && Object.freeze({ ...source.relation }),
      conflict: state.conflict,
      contributions: Object.freeze([]),
    })
    const contributions = []
    if (!state.conflict) {
      for (const module of modules) {
        const contribution = module.project(base)
        if (contribution !== undefined) contributions.push(Object.freeze({ ...contribution }))
      }
    }
    state.snapshot = Object.freeze({ ...base, contributions: Object.freeze(contributions) })
    return state.snapshot
  }

  /**
   * Check all claims, including claims made after the prompt snapshot froze.
   * @param sessionId - Session about to enter a step.
   * @param turn - Active turn number.
   * @param resolveRelation - Synchronous external binding lookup.
   * @returns whether claims resolve to incompatible relationships.
   */
  hasConflict(sessionId: SessionId, turn: number, resolveRelation: ResolveRelation): boolean {
    const state = this.turns.get(sessionId)
    if (state?.turn !== turn) return false
    this.evaluateClaims(state, resolveRelation)
    return state.conflict
  }

  /**
   * Read the snapshot without evaluating the prompt.
   * @param sessionId - Session to inspect.
   * @returns the snapshot once evaluated.
   */
  get(sessionId: SessionId): SubjectSnapshot | undefined {
    return this.turns.get(sessionId)?.snapshot
  }

  /**
   * Read the latest known external attribution for a session, even before prompt freeze.
   * @param sessionId - Session to inspect.
   * @returns the latest external attribution if any.
   */
  getLatestAttribution(sessionId: SessionId): TurnAttribution | undefined {
    return this.latestAttributions.get(sessionId)
  }

  /**
   * Release state for a completed turn.
   * @param sessionId - Session ending the turn.
   * @param turn - Durable turn number.
   * @returns whether the specified turn was active and released.
   */
  end(sessionId: SessionId, turn: number): boolean {
    return this.turns.get(sessionId)?.turn === turn && this.turns.delete(sessionId)
  }

  /**
   * Release a session's active turn and any queued attribution.
   * @param sessionId - Disposed session.
   */
  dispose(sessionId: SessionId): void {
    this.turns.delete(sessionId)
    this.latestAttributions.delete(sessionId)
    for (const [messageId, entry] of this.messages) {
      if (entry.sessionId === sessionId) this.messages.delete(messageId)
    }
  }
}

/** Identity, attribution, and cognition interfaces for the Xingyao runtime. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import type XingyaoService from './index.ts'

type MessageId = SessionEventMap['user/message']['id']

/** Stable identifier of the assistant's identity. */
export type SubjectId = Branded<'XingyaoSubjectId'>
/** Stable identifier shared by bindings for the same relationship. */
export type RelationId = Branded<'XingyaoRelationId'>
/** Source namespace for an external identity. */
export type ChannelKind = 'web' | 'onebot11' | 'schedule' | 'internal'

/** Address of a user within one account and channel. */
export interface ExternalIdentity {
  readonly channel: ChannelKind
  readonly accountId: string
  readonly externalUserId: string
}

/** Durable assistant identity and prompt instructions. */
export interface IdentityProfile {
  readonly subjectId: SubjectId
  readonly name: string
  readonly personality: string
  readonly values: string
  readonly languageStyle: string
  readonly guardrails: string
  readonly revision: number
  readonly updatedAt: number
}

/** Relationship classification assigned by the operator. */
export type RelationRole = 'owner' | 'friend' | 'guest'

/** One external identity binding and its per-binding interaction statistics. */
export interface RelationRecord extends ExternalIdentity {
  readonly relationId: RelationId
  readonly role: RelationRole
  readonly displayName: string
  readonly lastSeenAt: number | null
  readonly interactionCount: number
}

/** Source evidence registered before a message is claimed. */
export type TurnAttribution =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'external'; readonly identity: ExternalIdentity }

/** Prompt context captured on first evaluation of a turn. */
export interface SubjectSnapshot {
  readonly sessionId: SessionId
  readonly turn: number
  readonly identity: IdentityProfile
  readonly attribution: TurnAttribution
  readonly relation: RelationRecord | undefined
  readonly conflict: boolean
  readonly contributions: readonly CognitiveContribution[]
}

/** A module's synchronous addition to the turn context. */
export interface CognitiveContribution {
  readonly text: string
}

/** A named contributor to turn context and post-turn processing. */
export interface CognitiveModule {
  readonly name: string

  /**
   * Project additional context from the frozen base snapshot.
   * @param snapshot - Turn context before module contributions.
   * @returns a contribution, or undefined when the module has no context.
   */
  project(snapshot: SubjectSnapshot): CognitiveContribution | undefined

  /**
   * Process a completed turn off the request path.
   * @param summary - Frozen context and durable completion details.
   * @returns resolution once processing settles.
   */
  absorb?(summary: TurnCompletedSummary): Promise<void>

  /**
   * Run scheduled module work when invoked by a future scheduler.
   * @param now - Unix time in milliseconds.
   * @returns resolution once scheduled work settles.
   */
  tick?(now: number): Promise<void>
}

/** Durable turn outcome paired with any prompt snapshot that was evaluated. */
export interface TurnCompletedSummary {
  readonly sessionId: SessionId
  readonly turn: number
  readonly endedAt: number
  readonly reason: SessionEventMap['turn/end']['reason']
  readonly snapshot: SubjectSnapshot | undefined
  readonly conflict: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    xingyao: XingyaoService
  }

  interface Events {
    /**
     * Associate a message with its source before inbox claim.
     * @mode emit
     * @param payload - Session, message ID and source evidence.
     */
    'xingyao/message-attribution'(payload: {
      sessionId: SessionId
      messageId: MessageId
      attribution: TurnAttribution
    }): void
  }
}

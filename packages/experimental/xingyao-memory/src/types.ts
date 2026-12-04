/** Durable records and extraction interfaces for Xingyao memory. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ChannelKind, RelationId, SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type XingyaoMemoryService from './index.ts'

/** Stable identifier of a stored memory. */
export type MemoryId = Branded<'XingyaoMemoryId'>

/** Classifies events, facts, and preferences or rules. */
export type MemoryKind = 'episodic' | 'semantic' | 'procedural'

/** Audience permitted to recall a memory. */
export type MemoryScope = 'global' | 'owner' | 'relation'

/** Channel where the memory originated, or manual entry. */
export type MemorySourceChannel = ChannelKind | 'manual'

/** Stored memory whose timestamps are Unix milliseconds and whose importance is in [0, 1]. */
export interface MemoryRecord {
  readonly id: MemoryId
  readonly kind: MemoryKind
  readonly scope: MemoryScope
  readonly relationId: RelationId | null
  readonly content: string
  readonly tags: readonly string[]
  readonly importance: number
  readonly sourceChannel: MemorySourceChannel
  readonly sourceSessionId: string | null
  readonly createdAt: number
  readonly updatedAt: number
  readonly archived: boolean
  readonly forgotten?: boolean | undefined
  readonly expiresAt?: number | null | undefined
  readonly revision?: number | undefined
  readonly provenance?: { readonly source: 'dayweave' | 'legacy-obsidian'; readonly sourceId: string; readonly metadata?: Readonly<Record<string, string>> | undefined } | undefined
  readonly topic?: string | undefined
}

/** Editable fields for a new or existing memory. An ID selects an existing record. */
export interface MemoryInput {
  readonly id?: MemoryId | undefined
  readonly kind: MemoryKind
  readonly scope: MemoryScope
  readonly relationId?: RelationId | null | undefined
  readonly content: string
  readonly tags?: readonly string[] | undefined
  readonly importance?: number | undefined
  readonly sourceChannel?: MemorySourceChannel | undefined
  readonly sourceSessionId?: string | null | undefined
  readonly archived?: boolean | undefined
  readonly expectedRevision?: number | undefined
  readonly requestId?: string | undefined
}

/** Operator filters. All specified fields must match. */
export interface MemoryQuery {
  readonly scope?: MemoryScope | undefined
  readonly relationId?: RelationId | undefined
  readonly kind?: MemoryKind | undefined
  readonly q?: string | undefined
  readonly includeArchived?: boolean | undefined
}

/** Extracts candidate memories from a completed turn's user text. */
export interface MemoryExtractor {
  /**
   * Propose new memories. The service assigns their audience and source.
   * @param userTexts - User text blocks admitted during the turn.
   * @param snapshot - Frozen subject context for the turn.
   * @returns candidates, synchronously or after asynchronous reflection.
   */
  (userTexts: readonly string[], snapshot: SubjectSnapshot): readonly MemoryInput[] | Promise<readonly MemoryInput[]>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Operator management and turn-scoped recall for Xingyao. */
    xingyaoMemory: XingyaoMemoryService
  }
}

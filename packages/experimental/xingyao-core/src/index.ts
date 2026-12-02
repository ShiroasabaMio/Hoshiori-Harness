/** Cordis service for Xingyao identity, bindings, and turn context. */

import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { registerXingyaoApi } from './api.ts'
import { identityDomain, identityInput, relationInput, relationKey, relationsDomain } from './domains.ts'
import { TurnSnapshotManager } from './snapshot.ts'
import type {
  CognitiveModule, ExternalIdentity, IdentityProfile, RelationRecord, SubjectSnapshot, TurnAttribution,
  TurnCompletedSummary,
} from './types.ts'

export type {
  ChannelKind, CognitiveContribution, CognitiveModule, ExternalIdentity, IdentityProfile, RelationId,
  RelationRecord, RelationRole, SubjectId, SubjectSnapshot, TurnAttribution, TurnCompletedSummary,
} from './types.ts'

type IdentityUpdate = Omit<IdentityProfile, 'subjectId' | 'revision' | 'updatedAt'>
type RelationBinding = Omit<RelationRecord, 'lastSeenAt' | 'interactionCount'>

const keyOf = ({ channel, accountId, externalUserId }: ExternalIdentity) => relationKey(channel, accountId, externalUserId)

/** Persists assistant identity and projects relationship context into agent turns. */
export default class XingyaoService extends Service {
  /** Required Cordis services. */
  static inject = ['agents', 'sessions', 'systemPrompt', 'storageDomain']

  private identities!: Domain<typeof identityDomain>
  private relations!: Domain<typeof relationsDomain>
  private readonly snapshots = new TurnSnapshotManager()
  private readonly modules = new Map<string, CognitiveModule>()
  private readonly writes = { tail: Promise.resolve() }

  /**
   * Declare the Xingyao service on the owning plugin context.
   * @param ctx - Owning plugin context.
   */
  constructor(ctx: Context) {
    super(ctx, 'xingyao')
  }

  /** @returns resolution after the domains open and runtime hooks are registered. */
  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    const identities = this.identities = await ctx.storageDomain.open(identityDomain)
    ctx.effect(() => () => identities.close())
    const relations = this.relations = await ctx.storageDomain.open(relationsDomain)
    ctx.effect(() => () => relations.close())
    ctx.effect(() => () => this.writes.tail)

    ctx.systemPrompt.section({
      name: 'xingyao:identity', order: 10, interpolate: false,
      text: assembleCtx => this.renderIdentitySection(assembleCtx.session?.id),
    })
    ctx.systemPrompt.context({
      name: 'xingyao:subject-state', order: 50, required: true, interpolate: false,
      text: assembleCtx => this.renderSubjectContext(assembleCtx.session?.id),
    })
    ctx.on('xingyao/message-attribution', ({ sessionId, messageId, attribution }) =>
      this.recordMessageAttribution(sessionId, messageId, attribution))
    ctx.on('session/event', (session, event) => {
      switch (event.type) {
        case 'turn/start':
          this.snapshots.start(session.id, event.data.turn)
          break
        case 'turn/end':
          this.completeTurn(session.id, event.time, event.data)
          break
        default:
          // Other Session events have no attribution lifecycle effect.
          break
      }
    })
    ctx.on('agent/inbox/claimed', ({ agent, message, turn }) =>
      this.snapshots.claim(agent.session.id, turn, message.id))
    ctx.on('session/disposed', session => this.snapshots.dispose(session.id))
    ctx.on('agent/pre-step', async ({ agent, turn }, next) => {
      const conflict = () => this.snapshots.hasConflict(agent.session.id, turn, this.relationLookup)
      if (conflict()) return { kind: 'reject' }
      const decision = await next()
      return conflict() ? { kind: 'reject' } : decision
    })
    ctx.inject(['connection'], scoped => registerXingyaoApi(scoped, scoped.connection, this))
  }

  private readonly relationLookup = (identity: ExternalIdentity) => this.resolveRelation(identity)

  private enqueueWrite<T>(write: () => Promise<T>): Promise<T> {
    const result = this.writes.tail.then(write)
    this.writes.tail = result.then(() => {}, () => {})
    return result
  }

  private renderIdentitySection(sessionId: SessionId | undefined): string {
    const snapshot = sessionId === undefined ? undefined : this.getSnapshot(sessionId)
    const { name, personality, values, languageStyle, guardrails } = snapshot?.identity ?? this.getIdentity()
    return [name, personality, values, languageStyle, guardrails].join('\n')
  }

  private renderSubjectContext(sessionId: SessionId | undefined): string {
    const snapshot = sessionId === undefined ? undefined : this.snapshots.resolveOrFreeze(
      sessionId, this.getIdentity(), this.relationLookup, this.modules.values(),
    )
    if (snapshot?.conflict) return '关系主体：冲突'
    const relation = snapshot?.relation
    const source = relation === undefined ? '关系主体：未知' : `关系主体：${relation.displayName}（${relation.role}）`
    return [source, ...(snapshot?.contributions.map(item => item.text) ?? [])].join('\n')
  }

  private completeTurn(sessionId: SessionId, endedAt: number, { turn, reason }: SessionEventMap['turn/end']): void {
    const snapshot = this.getSnapshot(sessionId)
    const conflict = this.snapshots.hasConflict(sessionId, turn, this.relationLookup)
    if (!this.snapshots.end(sessionId, turn)) return
    const summary: TurnCompletedSummary = Object.freeze({ sessionId, turn, endedAt, reason, snapshot, conflict })
    const relation = snapshot?.relation
    if (!conflict && relation !== undefined) {
      void this.enqueueWrite(async () => {
        const table = this.relations.table('relations')
        const key = keyOf(relation)
        const current = table.get(key)
        if (current?.relationId !== relation.relationId) return
        await table.put(key, Object.freeze({
          ...current,
          lastSeenAt: Math.max(current.lastSeenAt ?? 0, endedAt),
          interactionCount: current.interactionCount + 1,
        }))
      }).catch(error => this.ctx.logger.warn(`Xingyao relationship statistics update failed: ${String(error)}`))
    }
    for (const module of this.modules.values()) {
      void Promise.resolve()
        .then(() => module.absorb?.(summary))
        .catch(error => this.ctx.logger.warn(`Xingyao module '${module.name}' absorb failed: ${String(error)}`))
    }
  }

  /**
   * Register a module once within its caller's plugin lifetime.
   * @param module - Named synchronous projector and optional post-turn consumer.
   * @returns a disposer for this registration.
   */
  registerModule(module: CognitiveModule): () => Promise<void> {
    const ctx = this.ctx
    const { name } = module
    return ctx.effect(() => {
      if (this.modules.has(name)) throw new Error(`Xingyao module '${name}' is already registered`)
      this.modules.set(name, module)
      return () => { this.modules.delete(name) }
    })
  }

  /**
   * Read the committed assistant identity.
   * @returns the current identity profile.
   */
  getIdentity(): IdentityProfile {
    return Object.freeze({ ...this.identities.global.get() })
  }

  /**
   * Replace the editable identity fields in durable write order.
   * @param input - Complete editable identity fields.
   * @returns the committed profile with its new revision.
   */
  async updateIdentity(input: IdentityUpdate): Promise<IdentityProfile> {
    const fields = identityInput.parse(input)
    return this.enqueueWrite(async () => {
      const { subjectId, revision } = this.getIdentity()
      const profile = Object.freeze({ ...fields, subjectId, revision: revision + 1, updatedAt: Date.now() })
      await this.identities.global.set(profile)
      return profile
    })
  }

  /**
   * Resolve an external identity from the committed relations domain.
   * @param identity - Channel, account, and user address.
   * @returns the relationship binding if present.
   */
  resolveRelation(identity: ExternalIdentity): RelationRecord | undefined {
    const record = this.relations.table('relations').get(keyOf(identity))
    return record && Object.freeze({ ...record })
  }

  /**
   * Bind an external identity to a relationship. Rebinding to a different ID resets its statistics.
   * @param input - External address, relationship ID, role, and display name.
   * @returns the committed binding.
   */
  async bindRelation(input: RelationBinding): Promise<RelationRecord> {
    const fields = relationInput.parse(input)
    return this.enqueueWrite(async () => {
      const current = this.resolveRelation(fields)
      const sameRelation = current?.relationId === fields.relationId
      const record = Object.freeze({
        ...fields,
        lastSeenAt: sameRelation ? current.lastSeenAt : null,
        interactionCount: sameRelation ? current.interactionCount : 0,
      })
      await this.relations.table('relations').put(keyOf(record), record)
      return record
    })
  }

  /**
   * List the committed channel bindings.
   * @returns a point-in-time list of bindings.
   */
  listRelations(): readonly RelationRecord[] {
    return Array.from(this.relations.table('relations').entries(), ([, record]) => Object.freeze({ ...record }))
  }

  /**
   * Register attribution before a message is claimed.
   * @param sessionId - Session receiving the message.
   * @param messageId - Queued message identifier.
   * @param attribution - External source or explicit unknown.
   */
  recordMessageAttribution(sessionId: SessionId, messageId: SessionEventMap['user/message']['id'], attribution: TurnAttribution): void {
    this.snapshots.record(sessionId, messageId, attribution)
  }

  /**
   * Inspect the prompt context already evaluated for a session.
   * @param sessionId - Session to inspect.
   * @returns the active snapshot, if evaluated.
   */
  getSnapshot(sessionId: SessionId): SubjectSnapshot | undefined {
    return this.snapshots.get(sessionId)
  }

  /**
   * Summarize the committed identity and available cognition.
   * @returns the current identity revision, binding count, and module names.
   */
  getStatus(): { identityRevision: number; relationCount: number; modules: string[] } {
    return {
      identityRevision: this.getIdentity().revision,
      relationCount: this.relations.table('relations').size,
      modules: [...this.modules.keys()],
    }
  }
}

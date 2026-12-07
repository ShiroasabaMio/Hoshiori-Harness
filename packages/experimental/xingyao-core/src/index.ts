/** Cordis service for Xingyao identity, bindings, and turn context. */

import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { registerXingyaoApi } from './api.ts'
import {
  pingLlmTarget,
  RuntimeLogCollector,
  UsageTelemetryTracker,
  type ApiPingOptions,
  type ApiPingResult,
  type ApiPingTarget,
  type RuntimeLogLevel,
  type RuntimeLogsView,
  type TelemetryView,
} from './diagnostics.ts'
import {
  DEFAULT_PERSONA_PRESETS,
  identityDomain,
  identityInput,
  moduleLayoutDomain,
  personaPresetActionInput,
  personaPresetsDomain,
  relationInput,
  relationKey,
  relationsDomain,
  sessionRouteActionInput,
  sessionRoutesDomain,
  type ModuleLayout,
  type PersonaPreset,
  type PersonaPresetAction,
  type SessionOverrideRule,
  type SessionRouteAction,
  type SessionRouteScope,
} from './domains.ts'
import { TurnSnapshotManager } from './snapshot.ts'
import type {
  CognitiveModule, ExternalIdentity, IdentityProfile, RelationRecord, SubjectSnapshot, TurnAttribution,
  TurnCompletedSummary,
} from './types.ts'

export type {
  ChannelKind, CognitiveContribution, CognitiveModule, ExternalIdentity, IdentityProfile, RelationId,
  RelationRecord, RelationRole, SubjectId, SubjectSnapshot, TurnAttribution, TurnCompletedSummary,
} from './types.ts'
export type {
  PersonaPreset, PersonaPresetAction, SessionOverrideRule, SessionRouteAction, SessionRouteScope,
} from './domains.ts'
export type {
  ApiPingOptions, ApiPingResult, ApiPingTarget, RuntimeLogEntry, RuntimeLogLevel, RuntimeLogsView,
  TelemetryCallRecord, TelemetryModelSummary, TelemetryView,
} from './diagnostics.ts'

/** View returned to the Xingyao Space persona & system prompt editor. */
export interface PersonaLibraryView {
  readonly activePresetId: string
  readonly presets: readonly PersonaPreset[]
  readonly effectiveSystemPrompt: string
}

/** View returned to the Xingyao Space per-session routing editor. */
export interface SessionRoutesView {
  readonly rules: readonly SessionOverrideRule[]
}

/** Resolved effective persona and model override for a specific session. */
export interface ResolvedSessionOverride {
  readonly personaId?: string
  readonly provider?: string
  readonly model?: string
  readonly fallbackModels?: ReadonlyArray<{ readonly provider: string; readonly model: string }>
}

/** Saved configuration chosen for a Session and the rules it inherited. */
export interface SessionSettingsPreview {
  personaId: string
  personaRule?: string
  provider?: string
  model?: string
  modelRule?: string
  fallbackModels?: ReadonlyArray<{ readonly provider: string; readonly model: string }>
}

type IdentityUpdate = Omit<IdentityProfile, 'subjectId' | 'revision' | 'updatedAt'>
type RelationBinding = Omit<RelationRecord, 'lastSeenAt' | 'interactionCount'>

const keyOf = ({ channel, accountId, externalUserId }: ExternalIdentity) => relationKey(channel, accountId, externalUserId)

/** Persists assistant identity and projects relationship context into agent turns. */
export default class XingyaoService extends Service {
  /** Required Cordis services. */
  static inject = ['agents', 'sessions', 'systemPrompt', 'storageDomain']

  private identities!: Domain<typeof identityDomain>
  private relations!: Domain<typeof relationsDomain>
  private personas!: Domain<typeof personaPresetsDomain>
  private sessionRoutes!: Domain<typeof sessionRoutesDomain>
  private moduleLayout!: Domain<typeof moduleLayoutDomain>
  private readonly snapshots = new TurnSnapshotManager()
  private readonly logs = new RuntimeLogCollector()
  private readonly telemetry = new UsageTelemetryTracker()
  private readonly modules = new Map<string, CognitiveModule>()
  private readonly routeAppliedModels = new Map<SessionId, {
    applied: { provider: string; model: string }
    fallback?: { provider: string; model: string }
  }>()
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
    const personas = this.personas = await ctx.storageDomain.open(personaPresetsDomain)
    ctx.effect(() => () => personas.close())
    const sessionRoutes = this.sessionRoutes = await ctx.storageDomain.open(sessionRoutesDomain)
    ctx.effect(() => () => sessionRoutes.close())
    const moduleLayout = this.moduleLayout = await ctx.storageDomain.open(moduleLayoutDomain)
    ctx.effect(() => () => moduleLayout.close())
    await this.seedDefaultPersonas()
    const profileCtx = (ctx as unknown as { get?: (name: string) => { home?: string } | undefined }).get?.('profileContext')
    if (typeof profileCtx?.home === 'string' && profileCtx.home.trim().length > 0) {
      await this.telemetry.attachPersistence(`${profileCtx.home.replace(/[\\/]+$/u, '')}/xingyao-telemetry.json`)
      ctx.effect(() => () => { void this.telemetry.flushPersistence() })
    }
    ctx.effect(() => () => this.writes.tail)
    ctx.logger.exporter(this.logs)
    ctx.logger.info('Xingyao Core runtime diagnostics & log collector active.')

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
      this.telemetry.observeSessionEvent(session.id, event, this.classifySession(session.id).kind, ctx.logger)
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
    ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
      this.snapshots.claim(agent.session.id, turn, message.id)
      const override = this.resolveSessionOverride(agent.session.id)
      const tracked = this.routeAppliedModels.get(agent.session.id)
      if (override.provider !== undefined && override.model !== undefined) {
        if (tracked === undefined) {
          const current = typeof agent.model.current === 'function' ? agent.model.current() : undefined
          this.routeAppliedModels.set(agent.session.id, {
            applied: { provider: override.provider, model: override.model },
            ...(current ? { fallback: { provider: current.provider, model: current.model } } : {}),
          })
        } else {
          tracked.applied = { provider: override.provider, model: override.model }
        }
        agent.model.select({ provider: override.provider, model: override.model })
      } else if (tracked !== undefined) {
        // B3: Rule was deleted or model override cleared — restore previous/default model if still on our override.
        const current = typeof agent.model.current === 'function' ? agent.model.current() : undefined
        const stillOnOverride = current?.provider === tracked.applied.provider && current.model === tracked.applied.model
        this.routeAppliedModels.delete(agent.session.id)
        if (stillOnOverride) {
          const defaultSel = (this.ctx as unknown as { get?: (name: string) => unknown })
            .get?.('agentDefaultModel') as { currentSelection?: () => { provider: string; model: string } } | undefined
          const restore = tracked.fallback ?? defaultSel?.currentSelection?.()
          if (restore !== undefined) {
            agent.model.select({ provider: restore.provider, model: restore.model })
          }
        }
      }
    })
    ctx.on('session/disposed', (session) => {
      this.snapshots.dispose(session.id)
      this.telemetry.disposeSession(session.id)
      this.routeAppliedModels.delete(session.id)
    })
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

  private async seedDefaultPersonas(): Promise<void> {
    const table = this.personas.table('presets')
    if (Array.from(table.entries()).length > 0) return
    const current = this.getIdentity()
    for (const preset of DEFAULT_PERSONA_PRESETS) {
      const seeded: PersonaPreset = preset.id === 'xingyao-companion' && current.revision > 0
        ? {
          ...preset,
          identity: {
            name: current.name,
            personality: current.personality,
            values: current.values,
            languageStyle: current.languageStyle,
            guardrails: current.guardrails,
          },
          updatedAt: current.updatedAt,
        }
        : preset
      await table.put(seeded.id, seeded)
    }
  }

  private activePersona(): PersonaPreset | undefined {
    const activeId = this.personas.global.get().activePresetId
    return this.personas.table('presets').get(activeId)
  }

  private classifySession(sessionId: SessionId): { kind: 'desktop' | 'qq_friend' | 'qq_group'; targetId?: string } {
    const attr = this.snapshots.getLatestAttribution(sessionId)
    if (attr?.kind === 'external' && attr.identity.channel === 'onebot11') {
      const ext = attr.identity.externalUserId
      if (ext.startsWith('group:')) return { kind: 'qq_group', targetId: ext.slice('group:'.length) }
      return { kind: 'qq_friend', targetId: ext }
    }
    const imService = this.ctx.get('im') as { sessions?: { get?: (id: SessionId) => { key?: string } | undefined } } | undefined
    const imKey = imService?.sessions?.get?.(sessionId)?.key
    if (typeof imKey === 'string' && imKey.startsWith('hoshiori-onebot:')) {
      const groupIdx = imKey.indexOf(':group:')
      if (groupIdx !== -1) return { kind: 'qq_group', targetId: imKey.slice(groupIdx + ':group:'.length) }
      const friendIdx = imKey.indexOf(':friend:')
      if (friendIdx !== -1) return { kind: 'qq_friend', targetId: imKey.slice(friendIdx + ':friend:'.length) }
    }
    return { kind: 'desktop' }
  }

  /**
   * Resolve the effective persona and model override for a session.
   * Rules merge from most specific (session -> specific QQ group/friend -> channel default)
   * so a specific rule can override only persona while inheriting channel-default model.
   */
  resolveSessionOverride(sessionId: SessionId): ResolvedSessionOverride {
    const { personaId, provider, model, fallbackModels } = this.resolveSettingsRules(sessionId)
    return Object.freeze({
      ...(personaId === undefined ? {} : { personaId }),
      ...(provider === undefined || model === undefined ? {} : { provider, model }),
      ...(fallbackModels === undefined || fallbackModels.length === 0 ? {} : { fallbackModels }),
    })
  }

  /**
   * Explain how the saved settings resolve for an existing Session.
   * @param sessionId - Session with settings to inspect.
   * @returns Effective persona and any model override with the corresponding rule names.
   */
  inspectSessionSettings(sessionId: SessionId): SessionSettingsPreview {
    const { personaId, ...selection } = this.resolveSettingsRules(sessionId)
    return { ...selection, personaId: personaId ?? this.personas.global.get().activePresetId }
  }

  private resolveSettingsRules(sessionId: SessionId): Partial<SessionSettingsPreview> {
    const enabledRules = Array.from(this.sessionRoutes.table('rules').entries(), ([, rule]) => rule)
      .filter(rule => rule.enabled)
    if (enabledRules.length === 0) return Object.freeze({})

    const { kind, targetId } = this.classifySession(sessionId)
    const candidates: Array<{ scope: SessionRouteScope; targetId: string }> = [
      { scope: 'session', targetId: String(sessionId) },
    ]
    if (kind === 'qq_group') {
      if (targetId !== undefined) candidates.push({ scope: 'qq_group', targetId })
      candidates.push({ scope: 'qq_group_default', targetId: '*' })
    } else if (kind === 'qq_friend') {
      if (targetId !== undefined) candidates.push({ scope: 'qq_friend', targetId })
      candidates.push({ scope: 'qq_friend_default', targetId: '*' })
    } else {
      candidates.push({ scope: 'desktop_default', targetId: '*' })
    }

    let persona: SessionOverrideRule | undefined
    let modelRoute: SessionOverrideRule | undefined
    let fallbackRoute: SessionOverrideRule | undefined
    for (const candidate of candidates) {
      const matched = enabledRules.find(rule =>
        rule.scope === candidate.scope
        && (candidate.scope.endsWith('_default') || rule.targetId === candidate.targetId))
      if (matched === undefined) continue
      if (persona === undefined && matched.personaId !== null) persona = matched
      if (modelRoute === undefined && matched.provider !== null && matched.model !== null) {
        modelRoute = matched
        // If this more-specific rule explicitly sets a primary model, it also owns the fallback list
        // (even when empty) so parent/default fallbacks never leak into an explicitly overridden route.
        if (fallbackRoute === undefined) fallbackRoute = matched
      } else if (fallbackRoute === undefined && matched.fallbackModels !== undefined && matched.fallbackModels.length > 0) {
        fallbackRoute = matched
      }
      if (persona !== undefined && modelRoute !== undefined && fallbackRoute !== undefined) break
    }
    return Object.freeze({
      ...(persona?.personaId ? { personaId: persona.personaId, personaRule: persona.label || persona.scope } : {}),
      ...(modelRoute?.provider && modelRoute.model
        ? { provider: modelRoute.provider, model: modelRoute.model, modelRule: modelRoute.label || modelRoute.scope } : {}),
      ...(fallbackRoute?.fallbackModels && fallbackRoute.fallbackModels.length > 0
        ? { fallbackModels: Object.freeze(fallbackRoute.fallbackModels.map(item => Object.freeze({ ...item }))) }
        : {}),
    })
  }

  private renderIdentitySection(sessionId: SessionId | undefined): string {
    const overridePersonaId = sessionId === undefined ? undefined : this.resolveSessionOverride(sessionId).personaId
    const overriddenPreset = overridePersonaId === undefined ? undefined : this.personas.table('presets').get(overridePersonaId)
    if (overriddenPreset !== undefined) {
      const customPrompt = overriddenPreset.systemPrompt.trim()
      if (customPrompt.length > 0) return customPrompt
      const { name, personality, values, languageStyle, guardrails } = overriddenPreset.identity
      return [name, personality, values, languageStyle, guardrails].join('\n')
    }
    const active = this.activePersona()
    const customPrompt = active?.systemPrompt.trim()
    if (customPrompt !== undefined && customPrompt.length > 0) return customPrompt
    const snapshot = sessionId === undefined ? undefined : this.getSnapshot(sessionId)
    const { name, personality, values, languageStyle, guardrails } = snapshot?.identity ?? this.getIdentity()
    return [name, personality, values, languageStyle, guardrails].join('\n')
  }

  /** Return all configured per-session persona/model override rules. */
  getSessionRoutes(): SessionRoutesView {
    const scopeOrder: Record<SessionRouteScope, number> = {
      desktop_default: 0,
      qq_friend_default: 1,
      qq_group_default: 2,
      qq_friend: 3,
      qq_group: 4,
      session: 5,
    }
    const rules = Array.from(this.sessionRoutes.table('rules').entries(), ([, rule]) => rule)
      .sort((a, b) => (scopeOrder[a.scope] - scopeOrder[b.scope]) || (b.updatedAt - a.updatedAt))
    return Object.freeze({ rules: Object.freeze(rules) })
  }

  /** Create, update, or delete a per-session persona/model override rule. */
  async applySessionRouteAction(raw: SessionRouteAction): Promise<SessionRoutesView> {
    const action = sessionRouteActionInput.parse(raw)
    await this.enqueueWrite(async () => {
      const table = this.sessionRoutes.table('rules')
      if (action.action === 'delete') {
        if (table.get(action.id) === undefined) throw new Error(`Session route '${action.id}' does not exist.`)
        await table.delete(action.id)
        return
      }
      const isDefaultScope = action.rule.scope.endsWith('_default')
      const normalizedTarget = isDefaultScope ? '*' : action.rule.targetId
      // Reuse existing rule ID when saving the same (scope, targetId) without an explicit id.
      const existingSameTarget = action.rule.id === undefined
        ? Array.from(table.entries(), ([, r]) => r).find(r => r.scope === action.rule.scope && r.targetId === normalizedTarget)
        : undefined
      const id = action.rule.id ?? existingSameTarget?.id ?? `route-${randomUUID().slice(0, 8)}`
      const record: SessionOverrideRule = Object.freeze({
        id,
        scope: action.rule.scope,
        targetId: normalizedTarget,
        label: action.rule.label,
        enabled: action.rule.enabled,
        personaId: action.rule.personaId,
        provider: action.rule.provider,
        model: action.rule.model,
        ...(action.rule.fallbackModels.length > 0
          ? { fallbackModels: action.rule.fallbackModels.map(item => ({ provider: item.provider, model: item.model })) }
          : {}),
        updatedAt: Date.now(),
      })
      await table.put(id, record)
    })
    return this.getSessionRoutes()
  }

  /** Return all persona presets, the active preset ID, and the effective system prompt text. */
  getPersonaLibrary(): PersonaLibraryView {
    const activePresetId = this.personas.global.get().activePresetId
    const presets = Array.from(this.personas.table('presets').entries(), ([, preset]) => preset)
      .sort((a, b) => (a.id === activePresetId ? -1 : b.id === activePresetId ? 1 : b.updatedAt - a.updatedAt))
    return Object.freeze({
      activePresetId,
      presets: Object.freeze(presets),
      effectiveSystemPrompt: this.renderIdentitySection(undefined),
    })
  }

  /** Create, edit, activate, or delete a persona preset and keep active identity synced. */
  async applyPersonaAction(raw: PersonaPresetAction): Promise<PersonaLibraryView> {
    const action = personaPresetActionInput.parse(raw)
    await this.enqueueWrite(async () => {
      const table = this.personas.table('presets')
      if (action.action === 'save') {
        const id = action.preset.id ?? `persona-${randomUUID().slice(0, 8)}`
        const record: PersonaPreset = Object.freeze({
          id,
          title: action.preset.title,
          description: action.preset.description,
          systemPrompt: action.preset.systemPrompt,
          identity: identityInput.parse(action.preset.identity),
          updatedAt: Date.now(),
        })
        await table.put(id, record)
        if (this.personas.global.get().activePresetId === id) {
          await this.syncIdentityFromPreset(record)
        }
        return
      }
      if (action.action === 'activate') {
        const target = table.get(action.id)
        if (target === undefined) throw new Error(`Persona preset '${action.id}' does not exist.`)
        await this.personas.global.set(Object.freeze({ activePresetId: target.id }))
        await this.syncIdentityFromPreset(target)
        return
      }
      const all = Array.from(table.entries(), ([, item]) => item)
      if (all.length <= 1) throw new Error('At least one persona preset must remain.')
      if (table.get(action.id) === undefined) throw new Error(`Persona preset '${action.id}' does not exist.`)
      await table.delete(action.id)
      if (this.personas.global.get().activePresetId === action.id) {
        const fallback = all.find(item => item.id !== action.id)
        if (fallback !== undefined) {
          await this.personas.global.set(Object.freeze({ activePresetId: fallback.id }))
          await this.syncIdentityFromPreset(fallback)
        }
      }
    })
    return this.getPersonaLibrary()
  }

  private async syncIdentityFromPreset(preset: PersonaPreset): Promise<void> {
    const current = this.identities.global.get()
    await this.identities.global.set(Object.freeze({
      ...current,
      ...preset.identity,
      revision: current.revision + 1,
      updatedAt: Math.max(Date.now(), current.updatedAt),
    }))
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
   * Read the most recently committed module layout.
   * @returns The active owner's saved module layout.
   */
  getModuleLayout(): ModuleLayout {
    return this.moduleLayout.global.get()
  }

  /**
   * Save a complete layout in durable write order.
   * @param input - Validated order and fixed sizes.
   * @returns The committed layout.
   */
  updateModuleLayout(input: ModuleLayout): Promise<ModuleLayout> {
    return this.enqueueWrite(async () => {
      await this.moduleLayout.global.set(input)
      return this.getModuleLayout()
    })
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
      const targetKey = keyOf(fields)
      const isGroupTarget = fields.externalUserId.startsWith('group:')
      for (const [existingKey, existing] of this.relations.table('relations').entries()) {
        if (existingKey === targetKey) continue
        if (existing.relationId !== fields.relationId) continue
        if (isGroupTarget || existing.externalUserId.startsWith('group:')) {
          throw new Error(
            `Relation ID "${fields.relationId}" is already bound to "${existing.externalUserId}"; group relations must use a unique relationId to prevent cross-chat memory leakage.`,
          )
        }
      }
      const current = this.resolveRelation(fields)
      const sameRelation = current?.relationId === fields.relationId
      const record = Object.freeze({
        ...fields,
        lastSeenAt: sameRelation ? current.lastSeenAt : null,
        interactionCount: sameRelation ? current.interactionCount : 0,
      })
      await this.relations.table('relations').put(targetKey, record)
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

  /** Query captured Core runtime logs. */
  getRuntimeLogs(options?: {
    readonly level?: RuntimeLogLevel | 'all' | undefined
    readonly source?: string | undefined
    readonly q?: string | undefined
    readonly limit?: number | undefined
    readonly sinceId?: number | undefined
  }): RuntimeLogsView {
    return this.logs.query(options)
  }

  /** Clear the in-memory runtime log buffer. */
  clearRuntimeLogs(): RuntimeLogsView {
    this.logs.clear()
    return this.logs.query()
  }

  /** Return cumulative and per-call LLM token usage & response latency statistics. */
  getTelemetry(): TelemetryView {
    return this.telemetry.snapshot()
  }

  /** Clear accumulated runtime telemetry counters. */
  clearTelemetry(): TelemetryView {
    this.telemetry.clear()
    return this.telemetry.snapshot()
  }

  /**
   * Run live latency probes concurrently.
   * @param targets - Up to ten provider/model pairs.
   * @param options - Optional timeout and cancellation for the whole batch.
   * @returns One result per probed target.
   */
  async pingApiTargets(
    targets: readonly ApiPingTarget[],
    options?: ApiPingOptions,
  ): Promise<{ readonly results: readonly ApiPingResult[] }> {
    const capped = targets.slice(0, 10)
    const results = await Promise.all(capped.map(target => pingLlmTarget(this.ctx, target, options)))
    for (const r of options?.signal?.aborted ? [] : results) {
      if (r.ok) {
        this.ctx.logger.info('API ping OK: %s/%s · TTFT %dms · total %dms', r.provider, r.model, r.ttftMs ?? r.latencyMs, r.latencyMs)
      } else {
        this.ctx.logger.warn('API ping FAIL: %s/%s · %dms · %s', r.provider, r.model, r.latencyMs, r.error ?? 'unknown error')
      }
    }
    return Object.freeze({ results: Object.freeze(results) })
  }
}

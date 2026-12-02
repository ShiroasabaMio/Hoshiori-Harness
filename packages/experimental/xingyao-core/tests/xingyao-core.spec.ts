import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentRegistry, agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ConnectionAuthentication, HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { expect, it, onTestFinished, vi } from 'vitest'
import XingyaoService, { type RelationId, type TurnCompletedSummary } from '../src/index.ts'
import { identityDomain } from '../src/domains.ts'
import { TurnSnapshotManager } from '../src/snapshot.ts'

const friend = {
  channel: 'web',
  accountId: 'local',
  externalUserId: 'alice',
  relationId: brandString<RelationId>('alice'),
  role: 'friend',
  displayName: 'Alice',
} as const

const identity = {
  name: '星瑶·测试',
  personality: '冷静',
  values: '诚实',
  languageStyle: '清晰',
  guardrails: '以证据为准',
}

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-xingyao-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

async function boot(root: string, withConnection = false) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const mounted = await ctx.plugin(XingyaoService)
  const connection = withConnection
    ? await ctx.plugin(owner => {
      new ConnectionAuthentication(owner)
      new HostConnectionService(owner, [])
    })
    : undefined
  const service = ctx.get('xingyao')!
  return { ctx, service, mounted, connection }
}

function turnHarness(ctx: Context) {
  const session = ctx.sessions.create(brandString<SessionId>('xingyao-test'))
  const unused = (): never => { throw new Error('Fixture does not drive the Agent') }
  const agent: Agent = {
    id: session.id, session, ctx, options: {}, status: 'idle',
    get model() { return unused() },
    get inbox() { return unused() },
    cancel: unused, whenIdle: unused, runMaintenance: unused,
    send: unused, followup: unused, steer: unused, inject: unused,
  }
  const events = agentEvents(ctx, agent)
  const start = (turn: number) => session.append('turn/start', { turn })
  const end = (turn: number) => session.append('turn/end', { turn, reason: { kind: 'completed' } })
  const claim = (turn: number, source?: Readonly<Parameters<XingyaoService['resolveRelation']>[0]>) => {
    const message = createUserMessage({ content: [{ type: 'text', text: 'Hello' }], source: { kind: 'user' } })
    if (source !== undefined) {
      ctx.emit('xingyao/message-attribution', {
        sessionId: session.id, messageId: message.id, attribution: { kind: 'external', identity: source },
      })
    }
    events.emit('agent/inbox/claimed', { turn, message })
  }
  const assemble = () => ctx.systemPrompt.assemble({ session })
  const enter = (turn: number) => events.waterfall('agent/pre-step', {
    turn, step: 1, messages: [], signal: AbortSignal.timeout(5000), modelSelection: { provider: 'test', model: 'test' },
  }, async () => ({ kind: 'enter', messages: [], startsRequestSeries: true }))
  return { session, start, end, claim, assemble, enter }
}

it('persists identity revisions and account-scoped channel bindings across restart', async () => {
  const root = await tempRoot()
  const first = await boot(root)
  expect(first.service.getIdentity()).toMatchObject({ name: '星瑶', revision: 0 })
  const revisions = await Promise.all([
    first.service.updateIdentity({ ...identity, name: '第一版' }),
    first.service.updateIdentity(identity),
  ])
  expect(revisions.map(item => item.revision)).toEqual([1, 2])
  await first.service.bindRelation(friend)
  const onebot = { ...friend, channel: 'onebot11', accountId: 'bot-1', displayName: 'QQ Alice' } as const
  await first.service.bindRelation(onebot)
  await first.ctx.fiber.dispose()

  const second = await boot(root)
  expect(second.service.getIdentity()).toEqual(revisions[1])
  expect(second.service.resolveRelation(friend)).toMatchObject({ displayName: 'Alice' })
  expect(second.service.resolveRelation(onebot)).toMatchObject({ displayName: 'QQ Alice' })
  expect(second.service.resolveRelation({ ...onebot, accountId: 'bot-2' })).toBeUndefined()
  expect(second.service.listRelations()).toHaveLength(2)
})

it('freezes synchronous module projections across refresh and another assembly, then resets attribution', async () => {
  const { ctx, service } = await boot(await tempRoot())
  const h = turnHarness(ctx)
  await service.bindRelation(friend)
  const project = vi.fn(() => ({ text: 'Projected memory' }))
  const absorb = vi.fn(async (_summary: TurnCompletedSummary) => {})
  service.registerModule({ name: 'failing', project: () => undefined, absorb: async () => { throw new Error('broken module') } })
  const dispose = service.registerModule({ name: 'memory', project, absorb })
  h.start(1)
  h.claim(1, friend)
  const assembled = await h.assemble()
  const frozen = service.getSnapshot(h.session.id)
  expect(frozen).toMatchObject({ relation: { displayName: 'Alice' }, identity: { revision: 0 } })
  expect(Object.isFrozen(frozen)).toBe(true)

  await service.updateIdentity(identity)
  await service.bindRelation({ ...friend, displayName: 'Updated Alice' })
  const refreshed = ctx.systemPrompt.refreshContext(assembled, { session: h.session })
  expect(refreshed.contexts).toEqual(assembled.contexts)
  expect(refreshed.contexts).toContainEqual({
    name: 'xingyao:subject-state', text: '关系主体：Alice（friend）\nProjected memory', interpolate: false,
  })
  const reassembled = await h.assemble()
  expect(reassembled.sections.find(item => item.name === 'xingyao:identity'))
    .toEqual(assembled.sections.find(item => item.name === 'xingyao:identity'))
  expect(service.getSnapshot(h.session.id)).toBe(frozen)
  expect(project).toHaveBeenCalledTimes(1)
  expect(await h.enter(1)).toMatchObject({ kind: 'enter', startsRequestSeries: true })
  h.end(1)
  expect(absorb).not.toHaveBeenCalled()
  await vi.waitFor(() => {
    expect(absorb).toHaveBeenCalledWith(expect.objectContaining({ snapshot: frozen, turn: 1 }))
    expect(service.resolveRelation(friend)).toMatchObject({ interactionCount: 1, lastSeenAt: expect.any(Number) })
  })
  expect(service.getSnapshot(h.session.id)).toBeUndefined()
  await dispose()
  h.start(2)
  await h.assemble()
  expect(service.getSnapshot(h.session.id)).toMatchObject({ attribution: { kind: 'unknown' } })
  expect(project).toHaveBeenCalledTimes(1)
  h.end(2)
  h.start(3)
  h.claim(3)
  await h.assemble()
  expect(service.getSnapshot(h.session.id)).toMatchObject({ attribution: { kind: 'unknown' } })
})

it('rejects incompatible claims before and after freezing and accepts a shared relation ID across channels', async () => {
  const { ctx, service } = await boot(await tempRoot())
  const h = turnHarness(ctx)
  const same = { ...friend, channel: 'onebot11' } as const
  const other = { ...friend, externalUserId: 'bob', relationId: brandString<RelationId>('bob') }
  await Promise.all([service.bindRelation(friend), service.bindRelation(same), service.bindRelation(other)])

  h.start(1)
  h.claim(1, friend)
  h.claim(1, other)
  await h.assemble()
  expect(service.getSnapshot(h.session.id)).toMatchObject({ conflict: true, attribution: { kind: 'unknown' } })
  expect(await h.enter(1)).toEqual({ kind: 'reject' })
  h.end(1)

  h.start(2)
  h.claim(2, friend)
  h.claim(2, same)
  await h.assemble()
  const frozen = service.getSnapshot(h.session.id)
  expect(frozen).toMatchObject({ conflict: false, relation: { relationId: friend.relationId } })
  expect(await h.enter(2)).toMatchObject({ kind: 'enter' })
  h.claim(2, other)
  expect(await h.enter(2)).toEqual({ kind: 'reject' })
  expect(service.getSnapshot(h.session.id)).toBe(frozen)
  h.end(2)
  expect(service.resolveRelation(friend)?.interactionCount).toBe(0)
})

it('serves HTTP reads and validated writes, and disposes routes with the plugin', async () => {
  const { ctx, mounted } = await boot(await tempRoot(), true)
  const connection = ctx.get('connection')
  if (!(connection instanceof HostConnectionService)) throw new Error('Missing test connection')
  const shared = connection.createSharedFetchHandler('/api')
  const call = (route: string, input?: object) => shared.fetch(
    new Request(`http://local.test/api/hoshiori/xingyao/${route}`, input === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }), connection.browserPeer,
  )
  const initial = await call('identity')
  expect(initial.headers.get('cache-control')).toBe('no-store')
  expect(await initial.json()).toMatchObject({ ok: true, data: { name: '星瑶', revision: 0 } })
  expect(await (await call('identity', identity)).json()).toMatchObject({ ok: true, data: { ...identity, revision: 1 } })
  expect(await (await call('relations', friend)).json()).toMatchObject({ ok: true, data: friend })
  expect(await (await call('relations')).json()).toMatchObject({ ok: true, data: [friend] })
  expect(await (await call('status')).json()).toMatchObject({ ok: true, data: { identityRevision: 1, relationCount: 1 } })

  const invalid = await call('relations', { ...friend, role: 'admin' })
  expect(invalid.status).toBe(400)
  expect(invalid.headers.get('cache-control')).toBe('no-store')
  expect(await invalid.json()).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', field: 'role' } })
  await mounted.dispose()
  expect((await call('status')).status).toBe(404)
})

it('evicts oldest attribution at capacity and releases session-specific state on disposal', () => {
  const manager = new TurnSnapshotManager()
  const sessionId = brandString<SessionId>('retained')
  const otherSession = brandString<SessionId>('other')
  const attribution = { kind: 'external', identity: friend } as const
  const createMessage = () => createUserMessage({ content: [], source: { kind: 'user' } }).id
  const oldest = createMessage()
  manager.record(sessionId, oldest, attribution)
  for (let index = 0; index < 2047; index++) manager.record(otherSession, createMessage(), attribution)
  const newest = createMessage()
  manager.record(sessionId, newest, attribution)
  const resolve = () => ({ ...friend, lastSeenAt: null, interactionCount: 0 })
  const snapshot = () => manager.resolveOrFreeze(sessionId, identityDomain.global.initial, resolve, [])
  manager.start(sessionId, 1)
  manager.claim(sessionId, 1, oldest)
  expect(snapshot()?.attribution.kind).toBe('unknown')
  manager.start(sessionId, 2)
  manager.claim(sessionId, 2, newest)
  expect(snapshot()?.attribution.kind).toBe('external')
  manager.dispose(sessionId)
  expect(snapshot()).toBeUndefined()
  manager.start(sessionId, 3)
  manager.claim(sessionId, 3, newest)
  expect(snapshot()?.attribution.kind).toBe('unknown')
})

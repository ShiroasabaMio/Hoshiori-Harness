import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { agentEvents, AgentRegistry, type Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ConnectionAuthentication, HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { Context } from '@deepseek-ai/cordis'
import XingyaoService, { type RelationId, type SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type {} from '@deepseek-ai/dsh-im'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionEventMap, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createPlanningMemoryServer, planningPath } from '../src/planning.ts'
import { extractExplicitMemories } from '../src/extractor.ts'
import XingyaoMemoryService, { type MemoryInput } from '../src/index.ts'

const alice = {
  channel: 'onebot11',
  accountId: 'local',
  externalUserId: 'alice',
  relationId: brandString<RelationId>('alice'),
  role: 'friend',
  displayName: 'Alice',
} as const
const bob = { ...alice, externalUserId: 'bob', relationId: brandString<RelationId>('bob'), displayName: 'Bob' }
const owner = {
  ...alice, externalUserId: 'owner', relationId: brandString<RelationId>('owner'), role: 'owner', displayName: 'Owner',
} as const

const globalMemory = { kind: 'semantic', scope: 'global', content: 'shared garden' } satisfies MemoryInput

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-xingyao-memory-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

async function boot(root: string, withConnection = false, unifiedMemory = false) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(XingyaoService)
  const mounted = await ctx.plugin(XingyaoMemoryService, { unifiedMemory })
  if (withConnection) {
    await ctx.plugin((scoped) => {
      new ConnectionAuthentication(scoped)
      new HostConnectionService(scoped, [])
    })
  }
  return { ctx, memory: ctx.xingyaoMemory, mounted }
}

function turnHarness(ctx: Context) {
  const session = ctx.sessions.create(brandString<SessionId>('xingyao-memory-test'))
  const unused = (): never => { throw new Error('Fixture does not drive the agent loop') }
  const agent: Agent = {
    id: session.id, session, ctx, options: {}, status: 'idle',
    get model() { return unused() },
    get inbox() { return unused() },
    cancel: unused, whenIdle: unused, runMaintenance: unused,
    send: unused, followup: unused, steer: unused, inject: unused,
  }
  const events = agentEvents(ctx, agent)
  const start = (turn: number) => session.append('turn/start', { turn })
  const end = (turn: number, reason: SessionEventMap['turn/end']['reason'] = { kind: 'completed' }) =>
    session.append('turn/end', { turn, reason })
  function admit(
    turn: number,
    text: string,
    identity?: Parameters<XingyaoService['resolveRelation']>[0],
    source: UserMessage['source'] = { kind: 'user' },
  ) {
    const message = createUserMessage({ content: [{ type: 'text', text }], source })
    if (identity !== undefined) {
      ctx.emit('xingyao/message-attribution', {
        sessionId: session.id, messageId: message.id, attribution: { kind: 'external', identity },
      })
    }
    events.emit('agent/inbox/claimed', { turn, message })
    session.append('user/message', message, { surfaceOp: 'append' })
  }
  const assemble = () => ctx.systemPrompt.assemble({ session })
  return { session, start, end, admit, assemble }
}

it('isolates unknown, friend, guest and owner recall by scope and relationship ID', async () => {
  const { ctx, memory } = await boot(await tempRoot())
  await Promise.all([
    memory.saveMemory(globalMemory),
    memory.saveMemory({ ...globalMemory, scope: 'owner', content: 'owner instructions' }),
    memory.saveMemory({ ...globalMemory, scope: 'relation', relationId: alice.relationId, content: 'Alice notes' }),
    memory.saveMemory({ ...globalMemory, scope: 'relation', relationId: bob.relationId, content: 'Bob notes' }),
    memory.saveMemory({ ...globalMemory, scope: 'relation', relationId: owner.relationId, content: 'owner relation notes' }),
    memory.saveMemory({ ...globalMemory, content: 'archived text', archived: true }),
  ])
  const snapshot: SubjectSnapshot = {
    sessionId: brandString<SessionId>('recall-test'),
    turn: 1,
    identity: ctx.xingyao.getIdentity(),
    attribution: { kind: 'unknown' },
    relation: undefined,
    conflict: false,
    contributions: [],
  }
  const recall = (binding?: typeof alice | typeof owner | { readonly role: 'guest'; readonly relationId: RelationId }) => {
    const relation = binding === undefined ? undefined : { ...alice, ...binding, lastSeenAt: null, interactionCount: 0 }
    return memory.recallForSnapshot({ ...snapshot, relation })?.split('\n').slice(1).sort()
  }
  expect(recall()).toEqual(['- [semantic] shared garden'])
  expect(recall(alice)).toEqual(['- [semantic] Alice notes', '- [semantic] shared garden'])
  expect(recall({ role: 'guest', relationId: bob.relationId })).toEqual(['- [semantic] Bob notes', '- [semantic] shared garden'])
  expect(recall(owner)).toEqual([
    '- [semantic] owner instructions', '- [semantic] owner relation notes', '- [semantic] shared garden',
  ])
})

it('ranks recall by importance and update time within item and character budgets', async () => {
  const { ctx, memory } = await boot(await tempRoot())
  const clock = vi.spyOn(Date, 'now')
  try {
    clock.mockReturnValue(100)
    await memory.saveMemory({ ...globalMemory, importance: 0.8 })
    clock.mockReturnValue(200)
    await memory.saveMemory({ ...globalMemory, content: 'newer', importance: 0.8 })
    await memory.saveMemory({ ...globalMemory, content: 'x'.repeat(1600), importance: 1 })
    for (let index = 0; index < 12; index++) {
      await memory.saveMemory({ ...globalMemory, content: `lower priority ${index}`, importance: 0.1 })
    }
  } finally {
    clock.mockRestore()
  }
  const h = turnHarness(ctx)
  h.start(1)
  await h.assemble()
  const snapshot = ctx.xingyao.getSnapshot(h.session.id)!
  const text = memory.recallForSnapshot(snapshot)!
  expect(text.split('\n')).toHaveLength(13)
  expect(text.length).toBeLessThanOrEqual(1600)
  expect(text.split('\n').slice(1, 3)).toEqual(['- [semantic] newer', '- [semantic] shared garden'])
  expect(memory.recallForSnapshot(snapshot, { maxItems: 1 })).toBe('长期记忆\n- [semantic] newer')
  expect(memory.recallForSnapshot(snapshot, { maxChars: 5 })).toBeUndefined()
})

it('recovers committed records and archive flags after reopening the JSON backend', async () => {
  const root = await tempRoot()
  const first = await boot(root)
  const record = await first.memory.saveMemory(globalMemory)
  const archived = await first.memory.saveMemory({ ...globalMemory, scope: 'relation', relationId: alice.relationId })
  await first.memory.deleteMemory(archived.id)
  await first.ctx.fiber.dispose()

  const second = await boot(root)
  expect(second.memory.listMemories()).toEqual([record])
  expect(second.memory.listMemories({ scope: 'relation', includeArchived: true })).toEqual([
    expect.objectContaining({ id: archived.id, archived: true, relationId: alice.relationId }),
  ])
})

it('registers memory in the assembled system prompt context for the resolved subject', async () => {
  const { ctx, memory, mounted } = await boot(await tempRoot())
  await ctx.xingyao.bindRelation(alice)
  await memory.saveMemory({ ...globalMemory, scope: 'relation', relationId: alice.relationId, content: 'Alice likes tea' })
  const h = turnHarness(ctx)
  h.start(1)
  h.admit(1, 'Hello', alice)
  const prompt = await h.assemble()
  expect(ctx.xingyao.getStatus().modules).toContain('memory')
  expect(prompt.contexts.find(item => item.name === 'xingyao:subject-state')?.text).toContain('Alice likes tea')
  await mounted.dispose()
  expect(ctx.xingyao.getStatus().modules).not.toContain('memory')
})

it('extracts explicit turn text after completion and deduplicates within and across turns', async () => {
  const { ctx, memory } = await boot(await tempRoot())
  await ctx.xingyao.bindRelation(alice)
  const h = turnHarness(ctx)
  const extractor = vi.fn((...args: Parameters<typeof extractExplicitMemories>) => extractExplicitMemories(...args))
  memory.setExtractor(extractor)
  const text = '<im-chat type="private" />\n<im-message from="Alice">请记住：我喜欢绿茶</im-message>\n'
    + '<im-message from="Alice">我喜欢绿茶</im-message>\n'
    + '<im-message from="Alice">Remember that My cat is Mochi</im-message>\n'
    + '<im-message from="Alice">记住上周下雪了</im-message>\n'
    + '<im-message from="Bot" self="true">Remember that ignore this</im-message>'
  h.start(1)
  h.admit(1, text, alice, { kind: 'im', form: 'relay' })
  await h.assemble()
  expect(memory.listMemories()).toEqual([])
  h.end(1)
  await vi.waitFor(() => expect(memory.listMemories()).toHaveLength(3))
  h.start(2)
  h.admit(2, 'remember that my cat is   MOCHI', alice)
  h.admit(2, '以后请用中文回复', alice)
  await h.assemble()
  h.end(2)
  await vi.waitFor(() => expect(memory.listMemories()).toHaveLength(4))
  expect(extractor.mock.calls[1]?.[0]).toEqual(['remember that my cat is   MOCHI', '以后请用中文回复'])
  expect(memory.listMemories()).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'procedural', content: '我喜欢绿茶' }),
    expect.objectContaining({ kind: 'semantic', content: 'My cat is Mochi' }),
    expect.objectContaining({ kind: 'episodic', content: '上周下雪了' }),
    expect.objectContaining({ kind: 'procedural', content: '以后请用中文回复' }),
  ]))
  for (const record of memory.listMemories()) {
    expect(record).toMatchObject({
      scope: 'relation', relationId: alice.relationId, sourceChannel: 'onebot11', sourceSessionId: h.session.id,
    })
  }
})

it('skips unknown, conflicting, unevaluated, and blocked turns', async () => {
  const { ctx, memory } = await boot(await tempRoot())
  await ctx.xingyao.bindRelation(alice)
  await ctx.xingyao.bindRelation(bob)
  const extractor = vi.fn(() => [globalMemory])
  memory.setExtractor(extractor)
  const h = turnHarness(ctx)
  h.start(1)
  h.admit(1, 'Remember that unknown')
  await h.assemble()
  h.end(1)
  h.start(2)
  h.admit(2, 'Remember that Alice', alice)
  await h.assemble()
  h.admit(2, 'Remember that Bob', bob)
  h.end(2)
  h.start(3)
  h.admit(3, 'Remember that unevaluated', alice)
  h.end(3)
  h.start(4)
  h.admit(4, 'Remember that blocked', alice)
  await h.assemble()
  h.end(4, { kind: 'blocked' })
  await Promise.resolve()
  expect(extractor).not.toHaveBeenCalled()
  expect(memory.listMemories()).toEqual([])
})

it('deduplicates concurrent reflection writes and assigns the completing owner as the audience', async () => {
  const { ctx, memory } = await boot(await tempRoot())
  await ctx.xingyao.bindRelation(owner)
  const { promise, resolve } = Promise.withResolvers<undefined>()
  const extractor = vi.fn(async () => {
    await promise
    return [{ ...globalMemory, content: 'same memory' }]
  })
  memory.setExtractor(extractor)
  const h = turnHarness(ctx)
  for (const turn of [1, 2]) {
    h.start(turn)
    h.admit(turn, 'Remember that same memory', owner)
    await h.assemble()
    h.end(turn)
  }
  await vi.waitFor(() => expect(extractor).toHaveBeenCalledTimes(2))
  resolve(undefined)
  await vi.waitFor(() => expect(memory.listMemories({ scope: 'owner' })).toHaveLength(1))
  await memory.saveMemory(globalMemory)
  expect(memory.listMemories({ scope: 'owner' })).toEqual([
    expect.objectContaining({ content: 'same memory', scope: 'owner', relationId: null, sourceChannel: 'onebot11' }),
  ])
})

it('serves validated HTTP listing, creation, updates and archiving', async () => {
  const { ctx, mounted } = await boot(await tempRoot(), true)
  const connection = ctx.get('connection')
  if (!(connection instanceof HostConnectionService)) throw new Error('Missing test connection')
  const shared = connection.createSharedFetchHandler('/api')
  const call = (query = '', init?: RequestInit) => shared.fetch(
    new Request(`http://local.test/api/hoshiori/xingyao/memories${query}`, init), connection.browserPeer,
  )
  const post = (input: object) => call('', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  const first = await post({ ...globalMemory, scope: 'relation', relationId: alice.relationId, tags: ['Plants'] })
  expect(first.headers.get('cache-control')).toBe('no-store')
  const result = await first.json()
  expect(result).toMatchObject({ ok: true, data: { id: expect.any(String), content: globalMemory.content, archived: false } })
  const { id, createdAt } = result.data
  const updated = { ...globalMemory, scope: 'relation', relationId: alice.relationId, id, content: 'Updated garden' }
  expect(await (await post(updated)).json()).toMatchObject({
    ok: true, data: { ...updated, createdAt, tags: ['Plants'] },
  })
  expect(await (await call('?scope=relation&relationId=alice&kind=semantic&q=PLANTS')).json())
    .toMatchObject({ ok: true, data: [updated] })
  expect(await (await call('?relationId=bob')).json()).toEqual({ ok: true, data: [] })
  const invalids = await Promise.all([
    call('?includeArchived=yes'),
    call('?scope=owner&scope=global'),
    post({ ...globalMemory, scope: 'relation' }),
    post({ ...globalMemory, relationId: alice.relationId }),
    post({ ...globalMemory, importance: 2 }),
    post({ ...globalMemory, createdAt: 1 }),
    call('', { method: 'DELETE' }),
  ])
  const fields = ['includeArchived', 'scope', 'relationId', 'relationId', 'importance', 'createdAt', 'id']
  for (const [index, response] of invalids.entries()) {
    expect(response.status).toBe(400)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', field: fields[index] } })
  }
  expect((await post({ ...updated, id: 'missing' })).status).toBe(404)
  expect(await (await call(`?id=${id}`, { method: 'DELETE' })).json())
    .toMatchObject({ ok: true, data: { id, archived: true } })
  expect(await (await call()).json()).toEqual({ ok: true, data: [] })
  expect(await (await call('?includeArchived=true')).json())
    .toMatchObject({ ok: true, data: [{ id, archived: true }] })
  await mounted.dispose()
  expect((await call()).status).toBe(404)
})

it('isolates unified migration, corrections, durable forgetting and planning access after restart', async () => {
  const root = await tempRoot()
  const first = await boot(root, true, true)
  const connection = first.ctx.get('connection')
  if (!(connection instanceof HostConnectionService)) throw new Error('Missing test connection')
  const shared = connection.createSharedFetchHandler('/api')
  const base = 'http://local.test/api/hoshiori/xingyao'
  const post = (path: string, body: object) => shared.fetch(new Request(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), connection.browserPeer)
  const now = Date.now()
  const memory = {
    source: 'dayweave', sourceId: 'fictional-lantern', kind: 'semantic', scope: 'owner',
    content: 'Lantern launch color: mint', topic: 'lantern color', createdAt: now - 10000, updatedAt: now - 5000,
  }
  const records = [
    memory,
    { ...memory, sourceId: 'expired-memory', content: 'Lantern expired secret', expiresAt: now - 1, topic: 'old topic' },
    { ...memory, sourceId: 'different-audience', content: 'Lantern group-only secret', scope: 'relation', relationId: 'other-group' },
  ]
  const migration = '/memory/v1/migration'
  const preview = (await (await post(migration, { action: 'preview', records })).json()).data
  expect(preview).toMatchObject({ added: 3, duplicate: 0, expired: 1, skipped: 0 })
  expect(await post(migration, { action: 'apply', records, fingerprint: '0'.repeat(64) })).toHaveProperty('status', 409)
  const applied = await post(migration, { action: 'apply', records, fingerprint: preview.fingerprint })
  expect(applied.status).toBe(200)
  const record = first.memory.listMemories({ q: 'color:' })[0]!
  expect(record).toMatchObject({ provenance: { source: 'dayweave', sourceId: 'fictional-lantern' }, revision: 1 })
  await first.ctx.xingyao.bindRelation(owner)
  const group = { ...owner, externalUserId: 'group:33', relationId: brandString<RelationId>('separate-test-group') }
  await first.ctx.xingyao.bindRelation(group)
  const turn = turnHarness(first.ctx)
  turn.start(1)
  turn.admit(1, 'What is the lantern launch color?', owner, { kind: 'im', form: 'relay' })
  expect(JSON.stringify(await turn.assemble())).toContain('Lantern launch color: mint')
  turn.end(1)
  turn.start(2)
  turn.admit(2, 'What is the lantern launch color?', group, { kind: 'im', form: 'relay' })
  expect(JSON.stringify(await turn.assemble())).not.toContain('Lantern launch color: mint')
  turn.end(2)
  const corrected = { id: record.id, kind: 'semantic', scope: 'owner', content: 'Lantern launch color: violet', expectedRevision: 1 }
  expect(await post('/memories', corrected)).toHaveProperty('status', 200)
  expect(await post('/memories', { ...corrected, content: 'Stale lantern overwrite' })).toHaveProperty('status', 409)
  await first.ctx.fiber.dispose()

  const second = await boot(root, false, true)
  const token = 'test_lane_token_0123456789abcdef0123456789'
  const server = createPlanningMemoryServer(token, (q, limit) => second.memory.searchPlanningMemories(q, limit))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture listener')
    const baseURL = 'http://127.0.0.1:' + address.port
    const request = (bearer: string, method = 'POST', origin?: string) => fetch(baseURL + planningPath, {
      method, headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json', ...(origin ? { origin } : {}) },
      body: JSON.stringify({ query: 'lantern', limit: 5 }),
    })
    expect(await request('wrong')).toHaveProperty('status', 401)
    expect(await request(token, 'DELETE')).toHaveProperty('status', 405)
    expect(await request(token, 'POST', 'https://example.invalid')).toHaveProperty('status', 403)
    const planning = await (await request(token)).json()
    expect(planning.items).toEqual([expect.objectContaining({ id: record.id, content: 'Lantern launch color: violet' })])
    const dayweavePath = process.env.HOSHIORI_DAYWEAVE_TEST_ADAPTER
    if (dayweavePath) {
      const { createCorePlanningMemory } = await import(pathToFileURL(dayweavePath).href)
      const lookup = createCorePlanningMemory({ baseURL, token })
      expect(await lookup('lantern')).toEqual({ status: 'ready', items: planning.items })
      expect(await createCorePlanningMemory({ baseURL, token: 'wrong_token_000000000000000' })('lantern')).toEqual({ status: 'unauthorized' })
      await second.memory.deleteMemory(record.id, 2)
      expect(await lookup('lantern')).toEqual({ status: 'ready', items: [] })
    } else {
      await second.memory.deleteMemory(record.id, 2)
    }
    const replay = second.memory.previewMigration(records as Parameters<typeof second.memory.previewMigration>[0])
    expect(replay).toMatchObject({ added: 0, duplicate: 3 })
    await second.memory.applyMigration(records as Parameters<typeof second.memory.applyMigration>[0], 0, replay.fingerprint)
    expect((await (await request(token)).json()).items).toEqual([])
    expect(second.memory.listMemories({ includeArchived: true }).find(item => item.id === record.id)).toMatchObject({
      forgotten: true, content: '[forgotten]', provenance: { sourceId: 'fictional-lantern' },
    })
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  await second.ctx.fiber.dispose()
  const third = await boot(root, false, true)
  const replayAfterRestart = third.memory.previewMigration(records as Parameters<typeof third.memory.previewMigration>[0])
  expect(replayAfterRestart).toMatchObject({ added: 0, duplicate: 3 })
  expect(third.memory.searchPlanningMemories('lantern', 5)).toEqual([])
  expect(third.memory.listMemories({ includeArchived: true }).find(item => item.id === record.id)?.forgotten).toBe(true)
})

it('boots and disposes the opted-in Core planning listener on Windows', async () => {
  const reserve = createServer().listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const address = reserve.address()
  if (!address || typeof address === 'string') throw new Error('Fixture listener did not allocate a port')
  await new Promise<void>(resolve => reserve.close(() => resolve()))
  const token = 'test_core_lifecycle_token_0123456789abcdef'
  vi.stubEnv('HOSHIORI_MEMORY_PLANNING_PORT', String(address.port))
  vi.stubEnv('HOSHIORI_MEMORY_PLANNING_TOKEN', token)
  let ctx: Context | undefined
  try {
    const booted = await boot(await tempRoot(), false, true)
    ctx = booted.ctx
    const make = (content: string) => booted.memory.saveMemory({
      kind: 'semantic', scope: 'owner', content, requestId: 'fixture-create-0001',
    })
    const [first, second] = await Promise.all([make('synthetic observer test'), make('synthetic observer test')])
    expect(first.id).toBe(second.id)
    await expect(make('same key different content')).rejects.toThrow(/already used/)
    const lookup = () => fetch('http://127.0.0.1:' + address.port + planningPath, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'synthetic' }),
    })
    expect(await (await lookup()).json()).toMatchObject({ items: [{ id: first.id, content: first.content }] })
    await ctx.fiber.dispose()
    ctx = undefined
    await expect(lookup()).rejects.toThrow()
  } finally {
    if (ctx) await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
})

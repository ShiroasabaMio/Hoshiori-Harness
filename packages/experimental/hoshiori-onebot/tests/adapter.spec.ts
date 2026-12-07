import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { createUserMessage, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { defineContentToolFixture, executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { Satori } from '@deepseek-ai/cordis-plugin-im-core'
import type { StoredReceipt } from '../../im/src/send.ts'
import { ImService } from '../../im/src/index.ts'
import { Config as ImConfig } from '../../im/src/config.ts'
import { boot, cleanRoots, insertions, type SessionsHarness } from '../../im/tests/support/sessions-harness.ts'
import * as plugin from '../src/index.ts'
import { allowed, classify, decode } from '../src/protocol.ts'
import { ReverseWebSocket } from '../src/transport.ts'

it('retains TXT references and does not accept another extension as a text attachment', () => {
  const decoded = decode({ ...event(5), message: [
    { type: 'file', data: { name: 'draft.TXT', file_id: 'qq-file' } },
    { type: 'file', data: { name: 'app.exe', file_id: 'other-file' } },
  ] }, SELF)
  expect(decoded?.files).toEqual([{ name: 'draft.TXT', id: 'qq-file' }])
  expect(decoded?.text).toBe('[TXT: draft.TXT][文件]')
})

const TOKEN = 'offline-test-token-000000'
const SELF = '9999'
const path = '/offline/onebot'
const headers = { Authorization: `Bearer ${TOKEN}`, 'X-Self-ID': SELF, 'X-Client-Role': 'Universal' }
const peers = ['1001', '1002']
const event = (id: number, user: string = peers[0]!, text = `input-${id}`) => ({
  post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: Number(SELF),
  user_id: Number(user), message_id: id, message: [{ type: 'text', data: { text } }],
})
const clients: WebSocket[] = []
const runtimes: SessionsHarness[] = []
const transports: ReverseWebSocket[] = []

function connect(port: number, overrides: Record<string, string> = {}, endpoint = path): WebSocket {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`, { headers: { ...headers, ...overrides } })
  clients.push(socket)
  return socket
}

async function reservePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

async function adapter(previous?: SessionsHarness, allowUserIds = peers, receipt: 'ok' | 'failed' | 'silent' = 'ok') {
  const base = await boot({ withoutStart: true, ...(previous && { root: previous.root, pool: previous.pool }) })
  runtimes.push(base)
  const ctx = base.ctx
  await ctx.plugin(Satori)
  ctx.provide('attachments', { saveImages: async () => [] } as never)
  const port = await reservePort()
  const config = plugin.Config({ port, path, selfId: SELF, accessToken: TOKEN, cwd: base.root, agentPreset: 'test-qq',
    provider: 'mock', model: 'mock', rpcTimeoutMs: 200, turnTimeoutMs: 5000,
    sources: { friend: { allowUserIds, imSourceId: 'qq-friends' } } })
  await ctx.plugin(ImService, ImConfig({ sources: [{ id: 'qq-friends', bot: `onebot11:${SELF}`,
    users: peers, chats: peers.map(id => `friend:${id}`), writable: true }] }))
  const intake = vi.fn()
  ctx.on('satori/receive', intake)
  const mounted = await ctx.plugin(plugin, config)
  const socket = connect(port)
  await once(socket, 'open')
  const calls: { action: string; params: { user_id: number; message: Array<{ data: { text: string } }> }; echo: string }[] = []
  socket.on('message', (data) => {
    calls.push(JSON.parse(data.toString()))
    if (receipt === 'ok') send(socket, { echo: calls.at(-1)!.echo, status: 'ok', retcode: 0, data: { message_id: 1000 + calls.length } })
    if (receipt === 'failed') send(socket, { echo: calls.at(-1)!.echo, status: 'failed', retcode: 100 })
  })
  return { base, ctx, port, socket, intake, calls, config, mounted }
}

const send = (socket: WebSocket, value: unknown) => socket.send(JSON.stringify(value))

afterEach(async () => {
  for (const socket of clients.splice(0)) socket.terminate()
  for (const transport of transports.splice(0)) await transport.close()
  for (const runtime of runtimes.splice(0).reverse()) await runtime.close()
})
afterAll(cleanRoots)

describe('OneBot protocol and admission policy', () => {
  it('classifies friend, group and group-temporary events independently of deployment policy', () => {
    const base = event(1)
    const group = { ...base, message_type: 'group', sub_type: 'normal', group_id: 31 }
    const temporary = { ...base, sub_type: 'group', sender: { group_id: 31 } }
    expect([base, group, temporary].map(classify)).toEqual(['friend', 'group', 'groupTemporary'])
    expect([base, group, temporary].map(value => decode(value, SELF)?.chatId))
      .toEqual(['friend:1001', 'group:31', 'groupTemporary:31:1001'])
    const config = plugin.Config({ accessToken: TOKEN, selfId: SELF, cwd: 'unused', agentPreset: 'qq', provider: 'mock', model: 'mock' })
    expect(config.sources.friend.enabled).toBe(true)
    expect(config.sources.group.enabled).toBe(false)
    expect(config.sources.groupTemporary.enabled).toBe(false)
    expect(allowed(config, 'friend', '1001')).toBe(false)
    const enabled = { ...config, sources: { ...config.sources,
      group: { enabled: true, allowUserIds: ['1001'], allowGroupIds: ['31'], imSourceId: 'qq-groups' } } }
    expect(allowed(enabled, 'group', '1001', '31')).toBe(true)
    expect(allowed(enabled, 'group', '1002', '31')).toBe(true)
    expect(allowed(enabled, 'group', SELF, '31')).toBe(false)
    expect(allowed(enabled, 'group', '1001', '32')).toBe(false)
  })

  it('rejects unsafe IDs, foreign bot events, self messages and malformed image-only frames', () => {
    const base = event(1)
    for (const frame of [{ ...base, user_id: 2 ** 53 }, { ...base, self_id: 1 }, event(2, SELF),
      { ...base, message_id: null }, { ...base, message: '[CQ:image]' },
      { ...base, message: [{ type: 'image' }] }]) {
      expect(decode(frame, SELF)).toBeUndefined()
    }
    expect(decode(event(-1, '1001', ' <tag> [CQ:example] '), SELF)?.text).toBe(' <tag> [CQ:example] ')
  })
})

describe('OneBot reverse WebSocket', () => {
  async function transport(timeout = 200) {
    const receive = vi.fn(async (_frame: Record<string, unknown>) => {})
    const status = vi.fn()
    const ws = new ReverseWebSocket({ host: '127.0.0.1', port: 0, path, accessToken: TOKEN, selfId: SELF, rpcTimeoutMs: timeout }, receive, status, vi.fn())
    transports.push(ws)
    return { ws, port: await ws.start(), receive, status }
  }

  it.each([
    [{ Authorization: 'Bearer wrong' }, path, 401],
    [{ 'X-Self-ID': '9998' }, path, 403],
    [{ 'X-Client-Role': 'Event' }, path, 403],
    [{}, '/bad', 404],
  ] as const)('rejects incorrect handshake fields', async (change, endpoint, code) => {
    const { port, status } = await transport()
    const socket = connect(port, change, endpoint)
    await expect(once(socket, 'open')).rejects.toThrow(`Unexpected server response: ${code}`)
    expect(status).not.toHaveBeenCalled()
  })

  it('accepts reconnects and replaces the previous connection, discarding its queued frames and RPCs', async () => {
    const { port, ws, receive, status } = await transport()
    const hold = Promise.withResolvers<undefined>()
    receive.mockImplementationOnce(() => hold.promise)
    const first = connect(port)
    await once(first, 'open')
    send(first, event(1)); send(first, event(2))
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(1))
    const writing = expect(ws.request('send_private_msg', {})).rejects.toMatchObject({ published: 'unknown' })
    const closed = once(first, 'close')
    const second = connect(port)
    try {
      await once(second, 'open')
      await closed
      await writing
      send(second, event(3))
    } finally { hold.resolve(undefined) }
    await vi.waitFor(() => expect(receive.mock.calls.map(([frame]) => (frame as { message_id: number }).message_id)).toEqual([1, 3]))
    const disconnected = once(second, 'close')
    second.close()
    await disconnected
    await vi.waitFor(() => expect(status.mock.calls.flat()).toEqual([true, false, true, false]))
    const third = connect(port)
    await once(third, 'open')
    send(third, event(4))
    await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(3))
  })

  it('matches RPC responses by echo and distinguishes rejection, timeout and disconnected-before-write', async () => {
    const { port, ws } = await transport()
    await expect(ws.request('send_private_msg', {})).rejects.toMatchObject({ published: 'no' })
    const socket = connect(port)
    await once(socket, 'open')
    const received = once(socket, 'message')
    const rejected = expect(ws.request('send_private_msg', {})).rejects.toMatchObject({ published: 'no', code: 1404 })
    const [data] = await received
    const { echo } = JSON.parse(data.toString())
    send(socket, { echo: 'another-request', status: 'ok', retcode: 0 })
    send(socket, { echo, status: 'failed', retcode: 1404 })
    await rejected
    await expect(ws.request('send_private_msg', {})).rejects.toMatchObject({ published: 'unknown', message: expect.stringContaining('timed out') })
  })
})

describe('OneBot, IM host and AgentLoop integration', () => {
  it('filters groups, temporary chats, self, unauthorized users and non-text before IM intake, and dedupes redelivery', async () => {
    const app = await adapter()
    for (const frame of [{ ...event(1), message_type: 'group', group_id: 31 },
      { ...event(2), sub_type: 'group', group_id: 31 }, event(3, SELF), event(4, '1003'),
      { ...event(5), message: [{ type: 'image' }] }, { ...event(6), message_id: undefined }, event(7), event(7)]) {
      send(app.socket, frame)
    }
    await vi.waitFor(() => expect(app.calls).toHaveLength(1))
    await app.ctx.im.intake.idle()
    expect(app.intake).toHaveBeenCalledTimes(2)
    expect(app.base.model.requests).toHaveLength(1)
    expect(app.calls[0]).toMatchObject({ action: 'send_private_msg', params: { user_id: 1001, message: [{ data: { text: 'ack' } }] } })
  })

  it('unmounts the listener and releases its reply wait during an unfinished turn', async () => {
    const app = await adapter()
    const release = app.base.model.gate()
    try {
      send(app.socket, event(10))
      await vi.waitFor(() => expect(app.base.model.requests).toHaveLength(1))
      const closed = once(app.socket, 'close')
      await app.mounted.dispose()
      await closed
      await app.ctx.im.intake.idle()
      expect(app.ctx.bots.some(bot => bot.id === `onebot11:${SELF}`)).toBe(false)
      await expect(once(connect(app.port), 'open')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
    } finally { release() }
  })

  it('denies all input with an empty adapter allowlist even when IM would admit the sender', async () => {
    const app = await adapter(undefined, [])
    send(app.socket, event(1))
    const pong = once(app.socket, 'pong')
    app.socket.ping()
    await pong
    expect(app.intake).not.toHaveBeenCalled()
    expect(app.ctx.im.sessions.list()).toEqual([])
  })

  it('uses one ordered turn stream per friend, runs friends concurrently, and restores isolated contexts', async () => {
    const app = await adapter()
    const release = app.base.model.gate()
    try {
      send(app.socket, event(1, '1001', 'alpha-first'))
      send(app.socket, event(2, '1001', 'alpha-second'))
      send(app.socket, event(3, '1002', 'beta-first'))
      await vi.waitFor(() => expect(app.base.model.requests).toHaveLength(2))
      const firstPrompts = [app.base.model.promptText(0), app.base.model.promptText(1)]
      expect(firstPrompts.some(text => text.includes('alpha-first') && !text.includes('beta-first') && !text.includes('alpha-second'))).toBe(true)
      expect(firstPrompts.some(text => text.includes('beta-first') && !text.includes('alpha-first'))).toBe(true)
    } finally { release() }
    await vi.waitFor(() => expect(app.calls).toHaveLength(3))
    await app.ctx.im.intake.idle()
    const before = app.ctx.im.sessions.list().map(record => [record.key, record.sessionId]).sort()
    expect(before).toHaveLength(2)
    expect(app.base.model.promptText(2)).toContain('alpha-second')
    expect(app.base.model.promptText(2)).not.toContain('beta-first')
    const left = app.ctx.im.sessions.list().find(record => record.key.endsWith(':1001'))!
    expect(await insertions(app.base, left.sessionId)).toHaveLength(2)
    await app.base.close()
    runtimes.splice(runtimes.indexOf(app.base), 1)
    const restarted = await adapter(app.base)
    send(restarted.socket, event(1, '1001', 'duplicate across restart'))
    send(restarted.socket, event(4, '1001', 'alpha-restarted'))
    await vi.waitFor(() => expect(restarted.calls).toHaveLength(1))
    expect(restarted.ctx.im.sessions.list().map(record => [record.key, record.sessionId]).sort()).toEqual(before)
    expect(restarted.base.model.promptText(0)).toContain('alpha-second')
    expect(restarted.base.model.promptText(0)).not.toContain('beta-first')
    expect(restarted.base.model.promptText(0)).not.toContain('duplicate across restart')
  })
})

function textChunks(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
  ]
}

describe('OneBot reply ownership and delivery', () => {
  it('publishes the final text only, and discards tool and reasoning blocks and unrelated local turns', async () => {
    const app = await adapter()
    let steps = 0
    vi.spyOn(app.base.model, 'stream').mockImplementation(async function* () {
      if (steps++ === 0) {
        yield* textChunks('intermediate tool narration')
        yield { type: 'block-start', index: 1, blockType: 'tool-call' }
        yield { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'test-call' as ToolCallId, name: 'unavailable-tool', arguments: '{}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield* textChunks(steps === 2 ? 'final reply' : 'GUI-only reply')
      yield { type: 'block-start', index: 1, blockType: 'reasoning' }
      yield { type: 'block-end', index: 1, block: { type: 'reasoning', text: 'private reasoning' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })
    send(app.socket, event(10))
    await vi.waitFor(() => expect(app.calls).toHaveLength(1))
    await app.ctx.im.intake.idle()
    const { sessionId } = app.ctx.im.sessions.list()[0]!
    const agent = app.ctx.agents.get(sessionId)!
    const ended = Promise.withResolvers<undefined>()
    app.ctx.on('session/event', (session, e) => { if (session.id === sessionId && e.type === 'turn/end') ended.resolve(undefined) })
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Local action' }] }))
    await ended.promise
    expect(app.calls[0]?.params.message).toEqual([{ type: 'text', data: { text: 'final reply' } }])
    expect(app.calls).toHaveLength(1)
  })

  it.each(['max-tokens', 'error', 'aborted', 'empty'] as const)('does not send a %s turn', async (kind) => {
    const app = await adapter()
    const started = Promise.withResolvers<undefined>()
    vi.spyOn(app.base.model, 'stream').mockImplementation(async function* ({ signal }) {
      started.resolve(undefined)
      if (kind === 'error') throw new Error('private provider failure')
      if (kind === 'aborted') {
        await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
        signal?.throwIfAborted()
      }
      yield* textChunks(kind === 'empty' ? '   ' : 'truncated')
      yield { type: 'finish', reason: { kind: kind === 'max-tokens' ? 'max-tokens' : 'stop' } }
    })
    send(app.socket, event(10))
    await started.promise
    const { sessionId } = app.ctx.im.sessions.list()[0]!
    if (kind === 'aborted') await app.ctx.agents.get(sessionId)?.cancel({ kind: 'user' })
    await app.ctx.im.intake.idle()
    const kinds = app.ctx.agents.get(sessionId)?.session.snapshotEvents().flatMap(e => e.type === 'turn/end' ? [e.data.reason.kind] : [])
    expect(kinds).toEqual([kind === 'empty' ? 'completed' : kind])
    expect(app.calls).toHaveLength(0)
  })

  it.each(['failed', 'silent'] as const)('does not replay an outbound attempt when OneBot is %s', async (receipt) => {
    const app = await adapter(undefined, peers, receipt)
    send(app.socket, event(10))
    await vi.waitFor(() => expect(app.calls).toHaveLength(1))
    await app.ctx.im.intake.idle()
    const { sessionId } = app.ctx.im.sessions.list()[0]!
    expect((app.base.pool.media.get('im_receipts')?.tables.get('receipts')
      ?.get(`hoshiori-onebot:${sessionId}:onebot11:${SELF}|friend:1001:10`) as StoredReceipt | undefined)?.status)
      .toBe(receipt === 'failed' ? 'failed' : 'uncertain')
    const reconnected = connect(app.port)
    await once(reconnected, 'open')
    const replay = vi.fn()
    reconnected.on('message', replay)
    send(reconnected, event(10))
    await vi.waitFor(() => expect(app.intake).toHaveBeenCalledTimes(2))
    await app.ctx.im.intake.idle()
    expect(replay).not.toHaveBeenCalled()
  })

  it('blocks execution of tools registered inside the agent scope', async () => {
    const app = await adapter()
    send(app.socket, event(10))
    await vi.waitFor(() => expect(app.calls).toHaveLength(1))
    const { sessionId } = app.ctx.im.sessions.list()[0]!
    const agent = app.ctx.agents.get(sessionId)!
    const execute = vi.fn(async () => [])
    agent.ctx.tools.register(defineContentToolFixture({ name: 'local_fixture', description: '', parameters: {}, execute }))
    expect(agent.ctx.tools.getAll(agent).some(tool => tool.name === 'local_fixture')).toBe(true)
    const result = await executeModelToolFixture(app.ctx, { agent, name: 'local_fixture', callId: 'fixture-call' as ToolCallId,
      arguments: {}, signal: new AbortController().signal })
    expect(result).toMatchObject({ isError: true, error: { message: 'Tools are disabled for QQ conversations.' } })
    expect(execute).not.toHaveBeenCalled()
  })
})

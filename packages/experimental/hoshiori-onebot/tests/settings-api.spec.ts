import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { Satori } from '@deepseek-ai/cordis-plugin-im-core'
import { ConnectionAuthentication, HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { LocalCredentialProvider } from '../../../credentials/credentials-local/src/index.ts'
import { ImService } from '../../im/src/index.ts'
import { Config as ImConfig } from '../../im/src/config.ts'
import { boot, cleanRoots, type SessionsHarness } from '../../im/tests/support/sessions-harness.ts'
import * as plugin from '../src/index.ts'

const PROFILE = 'hoshiori-test'
const SECRET = 'test-only-snow-token-0000001'
const ROTATED = 'test-only-snow-token-0000002'
const SELF = '9999'
const FRIEND = '1001'
const runtimes: SessionsHarness[] = []
const sockets: WebSocket[] = []

async function reservePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

async function environment(previous?: SessionsHarness, bootstrap = plugin.Config({ enabled: false })) {
  const base = await boot({ withoutStart: true, withoutPresets: true, ...(previous && { root: previous.root, pool: previous.pool }) })
  runtimes.push(base)
  const ctx = base.ctx
  const dir = join(base.root, 'profiles', PROFILE)
  const other = join(base.root, 'profiles', 'other-profile')
  await mkdir(other, { recursive: true })
  await writeFile(join(other, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
  ctx.provide('profileContext', { name: PROFILE, dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: dir,
    cwd: base.root, home: base.root, startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined })
  const credentialsPath = join(base.root, '.credentials.yaml')
  await ctx.plugin(LocalCredentialProvider, { path: credentialsPath, watch: false })
  await ctx.plugin((owner) => { new ConnectionAuthentication(owner); new HostConnectionService(owner, []) })
  ctx.provide('agentPresets', { list: async () => [{ id: 'test-qq' }, { id: 'broken', broken: 'do not expose detail' }],
    mount: () => Promise.resolve() } as never)
  vi.spyOn(ctx.llm, 'listModels').mockResolvedValue([{ id: 'mock', name: 'Mock', provider: 'mock' }, { id: 'mock-2', name: 'Mock 2', provider: 'mock' }])
  await ctx.plugin(Satori)
  ctx.provide('attachments', { saveImages: async () => [] } as never)
  await ctx.plugin(ImService, ImConfig({ sources: [{ id: 'legacy-wide-open', bot: '*', writable: true }] }))
  const connection = ctx.get('connection') as HostConnectionService
  const shared = connection.createSharedFetchHandler('/api')
  const mounted = await ctx.plugin(plugin, bootstrap)
  const call = async (route: string, input?: unknown, peer = connection.browserPeer) => {
    const url = `http://local.test/api/hoshiori/onebot/${route}`
    const request = input === undefined ? new Request(url) : new Request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    })
    const response = await shared.fetch(request, peer)
    return { status: response.status, value: await response.json(), cache: response.headers.get('cache-control') }
  }
  return { base, ctx, credentialsPath, connection, shared, mounted, call }
}

function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/hoshiori/onebot`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Self-ID': SELF, 'X-Client-Role': 'Universal' },
  })
  sockets.push(socket)
  return socket
}

function incoming(socket: WebSocket, user: string, id: number) {
  socket.send(JSON.stringify({ post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: SELF,
    user_id: user, message_id: id, message: [{ type: 'text', data: { text: 'test' } }] }))
}

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const socket of sockets.splice(0)) socket.terminate()
  for (const runtime of runtimes.splice(0).reverse()) await runtime.close()
})
afterAll(cleanRoots)

describe('OneBot settings over the DSH owner API', () => {
  it('returns safe defaults, discovery and working directory validation', async () => {
    vi.stubEnv('HOSHIORI_ONEBOT_TOKEN', undefined)
    const app = await environment()
    const result = await app.call('config')
    expect(result).toMatchObject({ status: 200, cache: 'no-store', value: { ok: true, data: { revision: 0,
      config: { connection: { enabled: false, host: '127.0.0.1', port: 6200, websocketPath: '/hoshiori/onebot', selfId: null },
        accessControl: { allowUserIds: [], privateMessageEnabled: true, groupMessageEnabled: false, groupTemporaryMessageEnabled: false },
        agentBinding: { profile: PROFILE, preset: null, provider: null, model: null, workingDirectory: null } },
      authentication: { mode: 'bearer', token: { configured: false, source: 'unset' } },
      runtime: { state: 'disabled', listening: false, connected: false, selfId: null, restartRequired: false },
    } } })
    expect(await app.call('profiles')).toMatchObject({ value: { data: { profiles: [
      { id: PROFILE, active: true, editable: true }, { id: 'other-profile', active: false, editable: false },
    ] } } })
    expect(await app.call('presets')).toMatchObject({ value: { data: { presets: [
      { id: 'test-qq', available: true }, { id: 'broken', available: false },
    ] } } })
    expect((await app.call('models?provider=mock')).value.data.models).toEqual([
      { id: 'mock', name: 'Mock', provider: 'mock', acceptsText: true },
      { id: 'mock-2', name: 'Mock 2', provider: 'mock', acceptsText: true },
    ])
    expect(await app.call('working-directory', { workingDirectory: app.base.root })).toMatchObject({ status: 200, value: { data: { valid: true } } })
    expect(await app.call('working-directory', { workingDirectory: join(app.base.root, 'absent') })).toMatchObject({ status: 400,
      value: { error: { code: 'INVALID_WORKING_DIRECTORY' } } })
  })

  it('validates strictly before atomic save and returns a placeholder SnowLuma fragment', async () => {
    const app = await environment()
    const { config } = (await app.call('config')).value.data
    expect(await app.call('config', { expectedRevision: 0, config: { ...config, connection: { ...config.connection, port: 6199 } }, token: SECRET }))
      .toMatchObject({ status: 400, value: { error: { field: 'connection.port' } } })
    expect(await app.call('config', { expectedRevision: 0, config: { ...config, agentBinding: { ...config.agentBinding, workingDirectory: 'relative' } }, token: SECRET }))
      .toMatchObject({ status: 400, value: { error: { code: 'INVALID_WORKING_DIRECTORY' } } })
    expect(await app.call('validate', { config: { ...config, accessControl: { ...config.accessControl, groupMessageEnabled: true } } }))
      .toMatchObject({ status: 200, value: { ok: true, data: { valid: true } } })
    expect(await app.call('validate', { config: { ...config, accessControl: { ...config.accessControl, groupTemporaryMessageEnabled: true } } }))
      .toMatchObject({ status: 422, value: { error: { code: 'UNSUPPORTED_SOURCE' } } })
    const unchanged = (await app.call('config')).value.data
    expect(unchanged.revision).toBe(0)
    expect(unchanged.authentication.token.source).not.toBe('managed')
    const save = await app.call('config', { expectedRevision: 0, config: { ...config, connection: { ...config.connection,
      host: '::1', port: 6212, websocketPath: '/another/path' } }, token: SECRET })
    expect(save).toMatchObject({ status: 200, value: { data: { revision: 1, authentication: { token: { configured: true, source: 'managed' } },
      runtime: { appliedRevision: 1, restartRequired: false } } } })
    const fragment = await app.call('snowluma')
    expect(fragment.value.data).toEqual({ revision: 1, tokenPlaceholder: 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN', networks: { wsClients: [{
      name: 'hoshiori-onebot', enabled: false, url: 'ws://[::1]:6212/another/path', role: 'Universal',
      accessToken: 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN', messageFormat: 'array', reportSelfMessage: false, reconnectIntervalMs: 5000,
    }] } })
    expect(JSON.stringify([save, fragment])).not.toContain(SECRET)
    expect(await readFile(app.credentialsPath, 'utf8')).not.toContain(SECRET)
  })

  it('serializes competing writes, deduplicates adds and persists removals', async () => {
    const app = await environment()
    const results = await Promise.all(['1001', '1002'].map(userId => app.call('friends', { expectedRevision: 0, operation: 'add', userId })))
    expect(results.map(result => result.status).sort()).toEqual([200, 409])
    const winner = results.find(result => result.status === 200)!.value.data.allowUserIds[0]
    expect((await app.call('friends', { expectedRevision: 1, operation: 'add', userId: winner })).value.data.revision).toBe(1)
    expect((await app.call('friends', { expectedRevision: 1, operation: 'remove', userId: winner })).value.data).toMatchObject({ revision: 2, allowUserIds: [] })
    await app.base.close()
    const recovered = await environment(app.base)
    expect((await recovered.call('friends')).value.data).toMatchObject({ revision: 2, allowUserIds: [], runtime: { restartRequired: false } })
  })

  it('loads legacy auth, leaves a bind failure editable, and redacts the runtime error', async () => {
    vi.stubEnv('HOSHIORI_ONEBOT_TOKEN', SECRET)
    const busy = createServer().listen(0, '127.0.0.1')
    await once(busy, 'listening')
    try {
      const app = await environment(undefined, plugin.Config({ port: (busy.address() as AddressInfo).port, selfId: SELF,
        agentPreset: 'test-qq', provider: 'mock', model: 'mock', cwd: process.cwd() }))
      expect(await app.call('config')).toMatchObject({ status: 200, value: { data: {
        authentication: { token: { configured: true, source: 'legacy' } }, runtime: { state: 'error', appliedRevision: null,
          listening: false, recentError: { code: 'LISTEN_FAILED' } },
      } } })
      expect(JSON.stringify(await app.call('status'))).not.toContain(SECRET)
      expect(app.ctx.bots).toHaveLength(0)
    } finally {
      await new Promise<void>(resolve => busy.close(() => resolve()))
    }
  })

  it('applies model and ACL changes to an existing socket, then reloads the listener for port and token changes', async () => {
    const app = await environment()
    const { config } = (await app.call('config')).value.data
    const port = await reservePort()
    config.connection = { ...config.connection, enabled: true, port, selfId: SELF }
    config.agentBinding = { profile: PROFILE, provider: 'mock', model: 'mock', preset: 'test-qq', workingDirectory: app.base.root }
    expect(await app.call('config', { expectedRevision: 0, config, token: SECRET })).toMatchObject({ status: 200,
      value: { data: { runtime: { state: 'listening', appliedRevision: 1, restartRequired: false } } } })
    const socket = connect(port, SECRET)
    await once(socket, 'open')
    expect((await app.call('status')).value.data).toMatchObject({ state: 'connected', selfId: SELF, lastMessageAt: null })
    expect(app.ctx.im.source('legacy-wide-open', `onebot11:${SELF}`)).toBeUndefined()

    incoming(socket, FRIEND, 1)
    await vi.waitFor(async () => expect((await app.call('status')).value.data.lastMessageAt).not.toBeNull())
    expect(app.ctx.im.sessions.list()).toEqual([])

    const updated = {
      ...config,
      agentBinding: { ...config.agentBinding, model: 'mock-2' },
      accessControl: { ...config.accessControl, allowUserIds: [FRIEND] },
    }
    expect(await app.call('config', { expectedRevision: 1, config: updated })).toMatchObject({ status: 200,
      value: { data: { runtime: { state: 'connected', appliedRevision: 2, restartRequired: false } } } })
    expect(socket.readyState).toBe(WebSocket.OPEN)
    expect(app.ctx.im.source('hoshiori-onebot-friends', `onebot11:${SELF}`))
      .toMatchObject({ users: [FRIEND], chats: [`friend:${FRIEND}`] })

    app.base.model.reply = 'offline reply'
    const reply = once(socket, 'message')
    incoming(socket, FRIEND, 2)
    const [data] = await reply
    const action = JSON.parse(data.toString())
    expect(action).toMatchObject({ action: 'send_private_msg', params: { user_id: Number(FRIEND), message: [{ type: 'text', data: { text: 'offline reply' } }] } })
    socket.send(JSON.stringify({ echo: action.echo, status: 'ok', retcode: 0, data: { message_id: 123 } }))
    expect(app.ctx.im.sessions.list()).toMatchObject([{ composition: { provider: 'mock', model: 'mock-2' } }])

    expect(await app.call('friends', { expectedRevision: 2, operation: 'remove', userId: FRIEND })).toMatchObject({
      status: 200, value: { data: { revision: 3, allowUserIds: [], runtime: { state: 'connected', appliedRevision: 3, restartRequired: false } } },
    })
    expect(socket.readyState).toBe(WebSocket.OPEN)
    expect(app.ctx.im.source('hoshiori-onebot-friends', `onebot11:${SELF}`)).toBeUndefined()

    const nextPort = await reservePort()
    const closed = once(socket, 'close')
    const next = (await app.call('config')).value.data.config
    expect(await app.call('config', {
      expectedRevision: 3, config: { ...next, connection: { ...next.connection, port: nextPort } }, token: ROTATED,
    })).toMatchObject({ status: 200, value: { data: { runtime: { state: 'listening', appliedRevision: 4, restartRequired: false } } } })
    await closed
    await expect(once(connect(nextPort, SECRET), 'open')).rejects.toThrow('Unexpected server response: 401')
    const current = connect(nextPort, ROTATED)
    await once(current, 'open')

    const stopped = once(current, 'close')
    expect(await app.call('toggle', { enabled: false })).toMatchObject({
      status: 200, value: { data: { runtime: { state: 'disabled', appliedRevision: 5, restartRequired: false } } },
    })
    await stopped
  })

  it('hot-applies hedging and sends one QQ reply when the backup wins', async () => {
    const app = await environment()
    const { config } = (await app.call('config')).value.data
    const port = await reservePort()
    config.connection = { ...config.connection, enabled: true, port, selfId: SELF }
    config.agentBinding = { profile: PROFILE, provider: 'mock', model: 'mock', preset: 'test-qq', workingDirectory: app.base.root }
    config.accessControl = { ...config.accessControl, allowUserIds: [FRIEND] }
    expect((await app.call('config', { expectedRevision: 0, config, token: SECRET })).status).toBe(200)
    const socket = connect(port, SECRET)
    await once(socket, 'open')
    const hedging = { enabled: true, waitSeconds: 5, backups: [{ provider: 'mock', model: 'mock-2' }] }
    expect(await app.call('config', { expectedRevision: 1, config: { ...config, hedging } })).toMatchObject({
      status: 200, value: { data: { config: { hedging }, runtime: { state: 'connected', restartRequired: false } } },
    })
    expect(socket.readyState).toBe(WebSocket.OPEN)
    const original = app.base.model.stream.bind(app.base.model)
    const attempts: string[] = []
    const cancelled = Promise.withResolvers<undefined>()
    const spy = vi.spyOn(app.base.model, 'stream').mockImplementation(async function* (options) {
      attempts.push(options.model)
      if (options.model === 'mock') {
        const signal = options.signal
        if (signal === undefined) throw new Error('Missing primary signal')
        if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
        cancelled.resolve(undefined)
        return
      }
      yield* original(options)
    })
    try {
      app.base.model.reply = 'backup reply'
      const sends: unknown[] = []
      socket.on('message', (data) => {
        const action = JSON.parse(data.toString())
        if (action.action !== 'send_private_msg') return
        sends.push(action.params.message)
        socket.send(JSON.stringify({ echo: action.echo, status: 'ok', retcode: 0, data: { message_id: 124 } }))
      })
      incoming(socket, FRIEND, 3)
      await Promise.all([cancelled.promise, vi.waitFor(() => expect(sends).toHaveLength(1), { timeout: 10_000 })])
      expect(attempts).toEqual(['mock', 'mock-2'])
      expect(sends).toEqual([[{ type: 'text', data: { text: 'backup reply' } }]])
      await vi.waitFor(async () => {
        const received = await app.call('activity')
        expect(received.value.data).toEqual([expect.objectContaining({
          chat: `friend:${FRIEND}`, route: 'mock/mock-2', state: 'confirmed',
        })])
      })
      expect(await app.call('chat-pause', { chat: `friend:${FRIEND}`, paused: true, expectedRevision: 2 }))
        .toMatchObject({ status: 200, value: { data: { pausedChats: [`friend:${FRIEND}`] } } })
      incoming(socket, FRIEND, 4)
      await vi.waitFor(async () => expect((await app.call('activity')).value.data[0]).toMatchObject({
        state: 'ignored', reason: 'chat-paused',
      }))
      expect(attempts).toHaveLength(2)
      expect(sends).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  }, 15_000)

  it('sends a saved reminder to the bound owner and refuses another recipient', async () => {
    const app = await environment()
    app.ctx.provide('xingyao', {
      resolveRelation: ({ externalUserId }: { externalUserId: string }) =>
        externalUserId === FRIEND ? { role: 'owner' } : undefined,
    } as never)
    const { config } = (await app.call('config')).value.data
    const port = await reservePort()
    config.connection = { ...config.connection, enabled: true, port, selfId: SELF }
    config.agentBinding = { profile: PROFILE, provider: 'mock', model: 'mock', preset: 'test-qq', workingDirectory: app.base.root }
    config.accessControl = { ...config.accessControl, allowUserIds: [FRIEND, '1002'] }
    expect((await app.call('config', { expectedRevision: 0, config, token: SECRET })).status).toBe(200)
    const socket = connect(port, SECRET)
    await once(socket, 'open')
    const sent: unknown[] = []
    socket.on('message', (data) => {
      const action = JSON.parse(data.toString())
      sent.push(action.params.message)
      socket.send(JSON.stringify({ echo: action.echo, status: 'ok', retcode: 0, data: { message_id: sent.length + 200 } }))
    })
    incoming(socket, FRIEND, 89)
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 4000 })
    const schedule = { action: 'create', due: Date.now() + 500, text: '休息一下' }
    expect((await app.call('reminders', { ...schedule, chat: 'friend:1002' })).status).toBe(403)
    expect(await app.call('reminders', { ...schedule, chat: `friend:${FRIEND}` }))
      .toMatchObject({ status: 200, value: { data: { state: 'pending' } } })
    await vi.waitFor(async () => expect((await app.call('reminders')).value.data).toMatchObject([
      { state: 'confirmed', chat: `friend:${FRIEND}` },
    ]), { timeout: 5000 })
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual([{ type: 'text', data: { text: '休息一下' } }])
  }, 12_000)

  it('uses the shared owner authorization and removes its routes when the plugin unloads', async () => {
    const app = await environment()
    const request = () => new Request('http://local.test/api/hoshiori/onebot/config')
    const guest = app.connection.createPeer({ principal: { kind: 'test-guest' } as never })
    expect((await app.shared.fetch(request(), guest)).status).toBe(403)
    await app.mounted.dispose()
    expect((await app.shared.fetch(request(), app.connection.browserPeer)).status).toBe(404)
  })
})

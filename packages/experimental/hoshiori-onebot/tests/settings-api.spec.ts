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
  vi.spyOn(ctx.llm, 'listModels').mockResolvedValue([{ id: 'mock', name: 'Mock', provider: 'mock' }])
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
    expect((await app.call('models?provider=mock')).value.data.models).toEqual([{ id: 'mock', name: 'Mock', provider: 'mock', acceptsText: true }])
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
      runtime: { appliedRevision: 0, restartRequired: true } } } })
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

  it('consumes the saved ACL and verifier together on restart and still replies over OneBot', async () => {
    const initial = await environment()
    const { config } = (await initial.call('config')).value.data
    const port = await reservePort()
    config.connection = { ...config.connection, enabled: true, port, selfId: SELF }
    config.agentBinding = { profile: PROFILE, provider: 'mock', model: 'mock', preset: 'test-qq', workingDirectory: initial.base.root }
    expect(await initial.call('config', { expectedRevision: 0, config, token: SECRET })).toMatchObject({ status: 200,
      value: { data: { runtime: { state: 'disabled', restartRequired: true } } } })
    await initial.base.close()
    const active = await environment(initial.base)
    const socket = connect(port, SECRET)
    await once(socket, 'open')
    expect((await active.call('status')).value.data).toMatchObject({ state: 'connected', selfId: SELF, lastMessageAt: null, restartRequired: false })
    // The managed bot must not fall through to the permissive static wildcard.
    const chat = { id: `friend:${FRIEND}`, type: 'direct' } as const
    expect(active.ctx.im.source('legacy-wide-open', `onebot11:${SELF}`)).toBeUndefined()
    incoming(socket, FRIEND, 1)
    await vi.waitFor(async () => expect((await active.call('status')).value.data.lastMessageAt).not.toBeNull())
    expect(active.ctx.im.sessions.list()).toEqual([])
    config.accessControl.allowUserIds = [FRIEND]
    expect(await active.call('config', { expectedRevision: 1, config, token: ROTATED })).toMatchObject({ status: 200,
      value: { data: { runtime: { state: 'connected', restartRequired: true, appliedRevision: 1 } } } })
    const closed = once(socket, 'close')
    await active.base.close()
    await closed
    const restored = await environment(active.base)
    expect(await restored.call('status')).toMatchObject({ value: { data: { state: 'listening', selfId: null, appliedRevision: 2, restartRequired: false } } })
    await expect(once(connect(port, SECRET), 'open')).rejects.toThrow('Unexpected server response: 401')
    const current = connect(port, ROTATED)
    await once(current, 'open')
    const imSource = restored.ctx.im.source('hoshiori-onebot-friends', `onebot11:${SELF}`)
    expect(imSource).toMatchObject({ users: [FRIEND], chats: [chat.id] })
    restored.base.model.reply = 'offline reply'
    const reply = once(current, 'message')
    incoming(current, FRIEND, 2)
    const [data] = await reply
    const action = JSON.parse(data.toString())
    expect(action).toMatchObject({ action: 'send_private_msg', params: { user_id: Number(FRIEND), message: [{ type: 'text', data: { text: 'offline reply' } }] } })
    current.send(JSON.stringify({ echo: action.echo, status: 'ok', retcode: 0, data: { message_id: 123 } }))
    await vi.waitFor(() => expect(restored.ctx.im.sessions.list()).toHaveLength(1))
    const disconnected = once(current, 'close')
    current.close()
    await disconnected
    await vi.waitFor(async () => expect((await restored.call('status')).value.data).toMatchObject({ state: 'listening', connected: false, selfId: null }))
  })

  it('uses the shared owner authorization and removes its routes when the plugin unloads', async () => {
    const app = await environment()
    const request = () => new Request('http://local.test/api/hoshiori/onebot/config')
    const guest = app.connection.createPeer({ principal: { kind: 'test-guest' } as never })
    expect((await app.shared.fetch(request(), guest)).status).toBe(403)
    await app.mounted.dispose()
    expect((await app.shared.fetch(request(), app.connection.browserPeer)).status).toBe(404)
  })
})

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { ChannelSettings, SettingsError, checkWorkingDirectory, fields, parseConfig, parseRevision, parseUserId, type ChannelConfig } from './settings.ts'
import { sourceRoutes } from './source-routes.ts'
import type { OneBotReminders } from './reminders.ts'

type Snapshot = Awaited<ReturnType<ChannelSettings['read']>>
const BASE = '/api/hoshiori/onebot'
const MAX_BODY = 32 * 1024
const TOKEN_PLACEHOLDER = 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN'

const ok = (data: unknown) => json({ ok: true, data }, 200)
const json = (data: unknown, status: number) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

async function body(request: Request, keys: readonly string[]): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new SettingsError('UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.', null, 415)
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new SettingsError('BODY_TOO_LARGE', 'Request exceeds 32 KiB.', null, 413)
  const raw = await request.arrayBuffer()
  if (raw.byteLength > MAX_BODY) throw new SettingsError('BODY_TOO_LARGE', 'Request exceeds 32 KiB.', null, 413)
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) } catch {
    throw new SettingsError('INVALID_JSON', 'Expected valid UTF-8 JSON.', null)
  }
  return fields(value, keys, 'body')
}

async function sourceCatalog<T>(query: () => Promise<T>): Promise<T> {
  try { return await query() } catch {
    throw new SettingsError('CATALOG_UNAVAILABLE', 'The requested DSH catalog is unavailable.', null, 503)
  }
}

function presets(ctx: Context) {
  return sourceCatalog(async () => {
    const registry = ctx.get('agentPresets')
    if (!registry) throw new Error()
    return (await registry.list()).map(row => ({ id: row.id, name: row.name ?? row.id, available: row.broken === undefined }))
  })
}

function profiles(ctx: Context, active: string) {
  return sourceCatalog(async () => {
    const profile = ctx.get('profileContext')
    if (!profile) throw new Error()
    const root = join(profile.home, 'profiles')
    const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const names = await Promise.all(entries.filter(entry => entry.isDirectory()).map(async (entry) => {
      try {
        const manifest = JSON.parse(await readFile(join(root, entry.name, 'package.json'), 'utf8'))
        return Array.isArray(manifest?.dsh?.profile?.bundles) ? entry.name : undefined
      } catch { return undefined }
    }))
    return [...new Set([active, ...names.filter(name => name !== undefined)])].sort()
      .map(id => ({ id, active: id === active, editable: id === active }))
  })
}

function providers(ctx: Context) {
  const runtime = ctx.get('llm')
  if (!runtime) throw new SettingsError('CATALOG_UNAVAILABLE', 'The DSH model catalog is unavailable.', null, 503)
  return runtime.listProviders().map(({ id, name }) => ({ id, name }))
}

async function models(ctx: Context, provider: string) {
  const runtime = ctx.get('llm')
  if (!runtime || !providers(ctx).some(row => row.id === provider)) {
    throw new SettingsError('UNKNOWN_PROVIDER', 'Select a registered DSH provider.', 'agentBinding.provider')
  }
  return sourceCatalog(async () => (await runtime.listModels(provider))
    .map(({ id, name, inputModalities }) => ({ provider, id, name, acceptsText: inputModalities?.includes('text') ?? true })))
}

export function validateSourcePolicy(config: ChannelConfig): void {
  const unsupported = (config.accessControl.groupMessageEnabled && !sourceRoutes.group && 'groupMessageEnabled')
    || (config.accessControl.groupTemporaryMessageEnabled && !sourceRoutes.groupTemporary && 'groupTemporaryMessageEnabled')
  if (unsupported) throw new SettingsError('UNSUPPORTED_SOURCE', 'This message source has no route in this build.',
    `accessControl.${unsupported}`, 422)
}

async function validateConfig(ctx: Context, settings: ChannelSettings, snapshot: Snapshot): Promise<void> {
  const { connection, agentBinding } = snapshot.config
  validateSourcePolicy(snapshot.config)
  if (agentBinding.profile !== settings.profile) {
    throw new SettingsError('PROFILE_MISMATCH', 'Open the target DSH profile to edit its channel settings.', 'agentBinding.profile', 422)
  }
  if (connection.enabled) {
    if (connection.selfId === null) throw new SettingsError('REQUIRED_FIELD', 'Enter the bot Self-ID.', 'connection.selfId', 422)
    if (settings.verifier(snapshot) === null) throw new SettingsError('TOKEN_REQUIRED', 'Set a dedicated access token.', 'token', 422)
    for (const key of ['preset', 'provider', 'model', 'workingDirectory'] as const) {
      if (agentBinding[key] === null) throw new SettingsError('REQUIRED_FIELD', 'Complete the Agent binding before enabling the adapter.', `agentBinding.${key}`, 422)
    }
  }
  if (agentBinding.workingDirectory !== null) await checkWorkingDirectory(agentBinding.workingDirectory)
  // A disabled channel can always be saved, including when an old catalog route disappeared.
  if (!connection.enabled) return
  if (!(await presets(ctx)).some(row => row.available && row.id === agentBinding.preset)) {
    throw new SettingsError('UNKNOWN_PRESET', 'Select an available preset in this DSH profile.', 'agentBinding.preset', 422)
  }
  const providerId = agentBinding.provider
  if (providerId === null || !(await models(ctx, providerId)).some(row => row.acceptsText && row.id === agentBinding.model)) {
    throw new SettingsError('UNKNOWN_MODEL', 'Select an advertised text model for this provider.', 'agentBinding.model', 422)
  }
  if (snapshot.config.hedging?.enabled === true) {
    const choices = new Map<string, Awaited<ReturnType<typeof models>>>()
    for (const { provider, model } of snapshot.config.hedging.backups) {
      if (provider === providerId && model === agentBinding.model) {
        throw new SettingsError('INVALID_INPUT', 'The primary model is already used when no backup is configured.', 'hedging.backups', 422)
      }
      const available = choices.get(provider) ?? await models(ctx, provider)
      choices.set(provider, available)
      if (!available.some(item => item.acceptsText && item.id === model)) {
        throw new SettingsError('UNKNOWN_MODEL', 'Select an advertised text model for each backup route.', 'hedging.backups', 422)
      }
    }
  }
}

export function registerSettingsApi(ctx: Context, connection: HostConnectionHandle, settings: ChannelSettings,
  status: (snapshot: Snapshot | undefined) => unknown,
  applySaved: (snapshot: Snapshot) => Promise<void>,
  features: {
    activity: () => unknown
    reminders: OneBotReminders
    createReminder: (input: unknown) => Promise<unknown>
  }): void {
  const route = (suffix: string, methods: ConnectionFetchMethod[], handle: (request: Request) => Promise<unknown>) => {
    connection.fetch.register({ path: `${BASE}/${suffix}`, methods, requestBody: 'buffered', async fetch(request) {
      try { return ok(await handle(request)) } catch (error) {
        if (error instanceof SettingsError) {
          return json({ ok: false, error: { code: error.code, message: error.message, field: error.field } }, error.status)
        }
        return json({ ok: false, error: { code: 'SETTINGS_UNAVAILABLE', message: 'Channel settings are unavailable.', field: null } }, 503)
      }
    } })
  }
  const readView = (snapshot: Snapshot) => ({ ...settings.publicView(snapshot), runtime: status(snapshot) })
  const apply = async (snapshot: Snapshot) => {
    await applySaved(snapshot)
    return readView(snapshot)
  }
  route('config', ['GET', 'POST'], async (request) => {
    if (request.method === 'GET') return readView(await settings.read())
    const input = await body(request, ['expectedRevision', 'config', 'token'])
    const expected = parseRevision(input.expectedRevision)
    const config = parseConfig(input.config)
    const current = await settings.read()
    if (current.revision !== expected) throw new SettingsError('REVISION_CONFLICT', 'Reload the current configuration before retrying.', 'expectedRevision', 409)
    const proposed = settings.proposed(current, config, input.token)
    await validateConfig(ctx, settings, proposed)
    return apply(await settings.update(expected, () => Promise.resolve(proposed)))
  })
  route('status', ['GET'], async () => status(await settings.read().catch(() => undefined)))
  route('activity', ['GET'], async () => features.activity())
  route('chat-pause', ['GET', 'POST'], async (request) => {
    if (request.method === 'GET') {
      const saved = await settings.read()
      return { revision: saved.revision, pausedChats: settings.runtimeConfig(saved).pausedChats }
    }
    const input = await body(request, ['chat', 'paused', 'expectedRevision'])
    if (typeof input.chat !== 'string' || !/^(?:friend|group):[1-9][0-9]{0,19}$/u.test(input.chat)
      || typeof input.paused !== 'boolean') throw new SettingsError('INVALID_INPUT', 'Expected a QQ chat and a pause state.')
    const { chat, paused } = input
    const saved = await settings.update(parseRevision(input.expectedRevision), async (current) => {
      const previous = settings.runtimeConfig(current).pausedChats
      const pausedChats = paused ? [...new Set([...previous, chat])] : previous.filter(item => item !== chat)
      return settings.proposed(current, parseConfig({ ...current.config, pausedChats }), undefined)
    })
    await applySaved(saved)
    return { revision: saved.revision, pausedChats: settings.runtimeConfig(saved).pausedChats }
  })
  route('reminders', ['GET', 'POST'], async (request) => {
    if (request.method === 'GET') return features.reminders.list()
    const input = await body(request, ['action', 'chat', 'text', 'due', 'id'])
    if (input.action === 'cancel') return features.reminders.cancel(input.id)
    if (input.action === 'create') {
      return features.createReminder({ chat: input.chat, text: input.text, due: input.due })
    }
    throw new SettingsError('INVALID_INPUT', 'Expected a reminder action.')
  })
  route('toggle', ['POST'], async (request) => {
    const input = await body(request, ['enabled'])
    if (typeof input.enabled !== 'boolean') {
      throw new SettingsError('INVALID_INPUT', 'Expected boolean enabled flag.', 'enabled')
    }
    const current = await settings.read()
    const config = parseConfig({
      ...current.config,
      connection: { ...current.config.connection, enabled: input.enabled },
    })
    const proposed = settings.proposed(current, config, undefined)
    await validateConfig(ctx, settings, proposed)
    return apply(await settings.update(current.revision, () => Promise.resolve(proposed)))
  })
  route('friends', ['GET', 'POST'], async (request) => {
    const list = (snapshot: Snapshot) => ({ revision: snapshot.revision, allowUserIds: snapshot.config.accessControl.allowUserIds,
      runtime: status(snapshot) })
    if (request.method === 'GET') return list(await settings.read())
    const input = await body(request, ['expectedRevision', 'operation', 'userId'])
    const id = parseUserId(input.userId)
    const { operation } = input
    if (operation !== 'add' && operation !== 'remove') throw new SettingsError('INVALID_INPUT', 'Use add or remove.', 'operation')
    const saved = await settings.update(parseRevision(input.expectedRevision), async (current) => {
      const next = new Set(current.config.accessControl.allowUserIds)
      if (operation === 'add') next.add(id)
      else next.delete(id)
      const config = parseConfig({ ...current.config, accessControl: { ...current.config.accessControl, allowUserIds: [...next] } })
      validateSourcePolicy(config)
      return settings.proposed(current, config, undefined)
    })
    await applySaved(saved)
    return list(saved)
  })
  route('profiles', ['GET'], async () => ({ profiles: await profiles(ctx, settings.profile) }))
  route('presets', ['GET'], async () => ({ profile: settings.profile, presets: await presets(ctx) }))
  route('models', ['GET'], async (request) => {
    const query = new URL(request.url).searchParams
    const list = providers(ctx)
    const selected = query.getAll('provider')
    if ([...query.keys()].some(key => key !== 'provider') || selected.length > 1 || selected[0] === '') {
      throw new SettingsError('INVALID_INPUT', 'Supply at most one provider.', 'provider')
    }
    const provider = selected[0] ?? null
    return { profile: settings.profile, providers: list, provider, models: provider === null ? [] : await models(ctx, provider) }
  })
  route('working-directory', ['POST'], async (request) => {
    const input = await body(request, ['workingDirectory'])
    await checkWorkingDirectory(input.workingDirectory)
    return { valid: true }
  })
  route('validate', ['POST'], async (request) => {
    const input = await body(request, ['config', 'token'])
    const proposed = settings.proposed(await settings.read(), parseConfig(input.config), input.token)
    await validateConfig(ctx, settings, proposed)
    return { valid: true }
  })
  route('snowluma', ['GET'], async () => {
    const snapshot = await settings.read()
    const { enabled, host, port, websocketPath } = snapshot.config.connection
    return { revision: snapshot.revision, tokenPlaceholder: TOKEN_PLACEHOLDER, networks: { wsClients: [{
      name: 'hoshiori-onebot', enabled, url: `ws://${host === '::1' ? '[::1]' : host}:${port}${websocketPath}`, role: 'Universal',
      accessToken: TOKEN_PLACEHOLDER, messageFormat: 'array', reportSelfMessage: false, reconnectIntervalMs: 5000,
    }] } }
  })
}

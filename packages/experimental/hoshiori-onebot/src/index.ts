import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import { OneBot, botId } from './adapter.ts'
import { Config, validate, type OneBotConfig, type SourceKind } from './config.ts'
import { imSources, sourceRoutes } from './source-routes.ts'
import { OneBotRoute } from './route.ts'
import { ChannelSettings, checkWorkingDirectory, parseConfig } from './settings.ts'
import { registerSettingsApi, validateSourcePolicy } from './settings-api.ts'

export { Config, type OneBotConfig }
export { MessageDebouncer, splitIntoBubbles } from './chat-rhythm.ts'
export type { BubbleSplitOptions, DebouncerOptions } from './chat-rhythm.ts'
export { GroupContextBuffer, ImageContextCache } from './group-buffer.ts'
export type { CachedImageEntry, GroupContextBufferOptions, GroupMessageEntry, ImageContextCacheOptions } from './group-buffer.ts'
export { GroupReplyGate, judgeGroupReply } from './group-gate.ts'
export type { GroupGateDecision, GroupReplyGateOptions, GroupReplyMode } from './group-gate.ts'
export const name = 'hoshiori-onebot'
export const inject = ['satori', 'im', 'agents', 'sessions', 'tools']

/** Mount the separate runtime under the lifetime of the channel plugin. */
async function mount(ctx: Context, config: OneBotConfig, verifier?: string, warn?: (message: string) => void): Promise<OneBot> {
  validate(config, verifier !== undefined)
  for (const source of Object.keys(config.sources) as SourceKind[]) {
    if (config.sources[source].enabled && !sourceRoutes[source]) throw new Error('Enabled OneBot source has no route.')
  }
  if (ctx.im.config.defaultDispatch !== undefined) throw new Error('OneBot requires IM without a default dispatcher.')
  const id = botId(config.selfId)
  if (ctx.bots.some(bot => bot.id === id)) throw new Error('OneBot account already has a mounted adapter.')
  const release = ctx.im.registerBotSources(id, imSources(config, id))
  const bot = new OneBot(ctx, config, verifier, warn)
  const route = new OneBotRoute(ctx, config, (groupId, msgId) => {
    bot.releaseActiveTurn(groupId, msgId)
  })
  const stop = ctx.effect(() => async () => { route.dispose(); await bot.dispose() })
  try {
    route.start()
    await bot.listen()
    return bot
  } catch (error) {
    await stop()
    await release()
    throw error
  }
}

/** Cordis boot composition. Settings remain reachable if the listener is inactive or fails. */
export async function apply(ctx: Context, config: OneBotConfig): Promise<void> {
  const profile = ctx.get('profileContext')
  const credentials = ctx.get('credentials')
  if (profile === undefined || credentials === undefined) {
    if (profile !== undefined && ctx.get('connection') !== undefined) throw new Error('OneBot settings require DSH credentials.')
    if (config.enabled ?? Boolean(config.selfId)) await mount(ctx, config)
    return
  }
  const settings = new ChannelSettings(credentials, profile.name, profile.dir, config)
  let applied: Awaited<ReturnType<ChannelSettings['read']>> | undefined
  let requestedEnabled = false
  let bot: OneBot | undefined
  let recentError: { code: string; message: string; at: string } | null = null
  const remember = (code: string, message: string) => {
    recentError = { code, message, at: new Date().toISOString() }
    ctx.logger.warn(message)
  }
  try {
    const startup = await settings.read()
    requestedEnabled = startup.config.connection.enabled
    if (requestedEnabled) {
      parseConfig(startup.config)
      validateSourcePolicy(startup.config)
      if (startup.config.agentBinding.profile !== profile.name) throw new Error('Profile mismatch.')
      await checkWorkingDirectory(startup.config.agentBinding.workingDirectory)
      bot = await mount(ctx, settings.runtimeConfig(startup), settings.verifier(startup) ?? undefined,
        message => remember('TRANSPORT_WARNING', message))
    }
    applied = startup
  } catch (error) {
    const listenFailed = error instanceof Error && 'code' in error && (error.code === 'EADDRINUSE' || error.code === 'EACCES' || error.code === 'EADDRNOTAVAIL')
    remember(listenFailed ? 'LISTEN_FAILED' : 'STARTUP_FAILED', listenFailed
      ? 'OneBot could not bind its configured address and port.' : 'OneBot could not start with the current profile and settings.')
  }
  ctx.inject(['systemPrompt'], (scoped) => {
    scoped.systemPrompt.section({
      name: 'hoshiori:onebot-vision',
      order: 68,
      interpolate: false,
      text: () => [
        '【QQ 图片查看规则】',
        '当收到的 QQ 私聊或群聊消息中包含 `[图片 #编号]`（例如 `[图片 #12.1]`）且画面未直接附带时，先调用 `im_read_image`（传入对应 `id`）查看图片后再回复，不要在未调用工具前直接说看不到图片。',
      ].join('\n'),
    })
  })
  ctx.inject(['connection'], (scoped) => {
    registerSettingsApi(scoped, scoped.connection, settings, (saved) => {
      const live = bot?.runtimeStatus() ?? { listening: false, connected: false, selfId: null, lastMessageAt: null }
      const restartRequired = saved === undefined || applied === undefined
        || JSON.stringify(saved.config) !== JSON.stringify(applied.config)
        || settings.verifier(saved) !== settings.verifier(applied)
      return { state: applied === undefined ? 'error' : !applied.config.connection.enabled ? 'disabled'
        : live.connected ? 'connected' : live.listening ? 'listening' : 'error',
      enabled: applied?.config.connection.enabled ?? requestedEnabled, ...live, recentError,
      savedRevision: saved?.revision ?? null, appliedRevision: applied?.revision ?? null,
      appliedConfig: applied?.config ?? null, restartRequired }
    })
  })
}

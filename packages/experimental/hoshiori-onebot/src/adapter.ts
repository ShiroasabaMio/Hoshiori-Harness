import { Bot, PlatformError, createRenderReport, h, normalize, toText } from '@deepseek-ai/cordis-plugin-im-core'
import type { Context, Fragment, SendResult, Target } from '@deepseek-ai/cordis-plugin-im-core'
import { messageId, type OneBotConfig } from './config.ts'
import { allowed, decode, object } from './protocol.ts'
import { routeFor } from './source-routes.ts'
import { ReverseWebSocket } from './transport.ts'

export function botId(selfId: string): string { return `onebot11:${selfId}` }

/** Bridge OneBot messages and explicit Satori chat targets. */
export class OneBot extends Bot<OneBotConfig> {
  private readonly transport: ReverseWebSocket

  constructor(ctx: Context, config: OneBotConfig, verifier?: string, warn = (message: string) => ctx.logger.warn(message)) {
    super(ctx, config, { id: botId(config.selfId), platform: 'qq', adapter: 'onebot11' })
    this.selfId = config.selfId
    this.transport = new ReverseWebSocket(config, event => this.receiveEvent(event),
      online => { if (online) this.online(); else this.offline() }, warn, verifier)
  }

  runtimeStatus() { return this.transport.status() }

  listen(): Promise<number> { return this.transport.start() }
  override async dispose(): Promise<void> {
    await this.transport.close()
    await super.dispose()
  }

  private async receiveEvent(event: Record<string, unknown>): Promise<void> {
    const value = decode(event, this.selfId)
    if (!value || !allowed(this.config, value.source, value.userId, value.groupId)) return
    const id = `${value.chatId}:${value.messageId}`
    await this.receive(this.session({
      id, type: 'message', timestamp: value.time,
      message: {
        id, time: value.time, chat: { id: value.chatId, type: value.source === 'group' ? 'group' : 'direct' },
        sender: { id: value.userId }, content: h('message', h.text(value.text)),
        mentions: { all: false, self: false, users: [] }, referrer: undefined,
      },
    }))
  }

  override async send(target: Target, fragment: Fragment): Promise<SendResult> {
    const destination = routeFor(this.config, target.chat)?.destination
    if (!destination || target.thread !== undefined) {
      throw new PlatformError('permission', 'OneBot outbound target is not enabled.', { published: 'no' })
    }
    const content = normalize(fragment)
    const text = toText(content)
    if (!text.trim() || Buffer.byteLength(text) > 8192) {
      throw new PlatformError('limit', 'OneBot reply is empty or exceeds the text limit.', { published: 'no' })
    }
    const data = await this.transport.request(destination.action, {
      ...destination.params,
      message: [{ type: 'text', data: { text } }],
    })
    const id = messageId(object(data)?.message_id)
    if (id === undefined) throw new PlatformError('fatal', 'OneBot success response has no usable message ID.')
    const time = Date.now()
    const result: SendResult = {
      handle: { bot: this.id, target, mode: 'text', parts: [{ id: `${target.chat.id}:${id}`, kind: 'text', time }],
        createdAt: time, edits: 0, content },
      report: createRenderReport(),
    }
    this.ctx.emit('send', this, result)
    return result
  }
}

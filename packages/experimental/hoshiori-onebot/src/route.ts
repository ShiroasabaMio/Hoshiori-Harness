import type { Context } from '@deepseek-ai/cordis'
import { h } from '@deepseek-ai/cordis-plugin-im-core'
import { deliveryMessageId, type ImChatKey, type ImMessageEvent, type ImOutcome, type ImSessionRecord } from '@deepseek-ai/dsh-im'
import type { Session, SessionEvent, SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import type { OneBotConfig } from './config.ts'
import { routeFor } from './source-routes.ts'
import { botId } from './adapter.ts'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Associate a message with its trusted source before inbox claim.
     * @mode emit
     * @param payload - Session, message ID, and external identity attribution.
     */
    'xingyao/message-attribution'(payload: {
      sessionId: SessionId
      messageId: SessionEventMap['user/message']['id']
      attribution:
        | { readonly kind: 'unknown' }
        | {
          readonly kind: 'external'
          readonly identity: {
            readonly channel: 'web' | 'onebot11' | 'schedule' | 'internal'
            readonly accountId: string
            readonly externalUserId: string
          }
        }
    }): void
  }
}

const OWNER = 'hoshiori-onebot'
interface Reply { session: Session; text: string }
interface PendingTurn {
  messageId: SessionEventMap['user/message']['id']
  turn?: number
  otherClaims: Set<number>
  text?: string | undefined
  resolve: (reply?: Reply) => void
}

/** Own the IM-to-Agent routing policy and reply correlation for this account. */
export class OneBotRoute {
  private closed = false
  private readonly pending = new Map<SessionId, PendingTurn>()

  constructor(private readonly ctx: Context, private readonly config: OneBotConfig) {}

  start(): void {
    const ctx = this.ctx
    ctx.on('im/message', (event, next) => this.route(event, next), { prepend: true })
    ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
      const pending = this.pending.get(agent.session.id)
      if (!pending) return
      if (message.id === pending.messageId) pending.turn = turn
      else if (pending.turn === undefined || turn === pending.turn) pending.otherClaims.add(turn)
    })
    ctx.on('session/event', (session, event) => { this.observe(session, event) })
    ctx.on('session/disposed', session => { this.pending.get(session.id)?.resolve() })
    ctx.on('tools/pre-execute', async (exec, next) => {
      const record = exec.agent && ctx.im.sessions.get(exec.agent.session.id)
      return this.owns(record) ? { kind: 'deny', reason: 'Tools are disabled for QQ conversations.' } : await next()
    }, { prepend: true })
  }

  dispose(): void {
    this.closed = true
    for (const pending of this.pending.values()) pending.resolve()
  }

  private owns(record: ImSessionRecord | undefined): boolean {
    return record?.owner === OWNER && record.key.startsWith(`${OWNER}:${this.config.selfId}:`)
  }

  private observe(session: Session, event: SessionEvent): void {
    const pending = this.pending.get(session.id)
    if (!pending || pending.turn === undefined) return
    if (event.type === 'assistant/message' && event.data.turn === pending.turn) {
      const blocks = event.data.message.content
      pending.text = blocks.some(block => block.type === 'tool-call') ? undefined
        : blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    }
    if (event.type === 'turn/end' && event.data.turn === pending.turn) {
      if (event.data.reason.kind === 'completed' && pending.text?.trim() && !pending.otherClaims.has(pending.turn)) {
        pending.resolve({ session, text: pending.text })
      } else pending.resolve()
    }
  }

  private writable(record: ImSessionRecord | undefined, chat: ImChatKey): boolean {
    return this.owns(record) && record?.bindings.length === 1
      && record.bindings[0]?.chat === chat && record.bindings[0].writable && record.bindings[0].thread === undefined
  }

  private async route(event: ImMessageEvent, next: () => Promise<ImOutcome>): Promise<ImOutcome> {
    if (event.message.chat.bot !== botId(this.config.selfId)) return await next()
    const { message, source } = event
    const { ref, key: chat } = message.chat
    const route = routeFor(this.config, ref, message.sender.id)
    if (this.closed || !route || message.sender.self
      || message.via !== 'platform' || message.thread !== undefined
      || source.id !== route.policy.imSourceId || source.bot !== message.chat.bot
      || !source.writable || !source.users?.includes(message.sender.id) || !source.chats?.includes(ref.id)) {
      return { kind: 'ignored', reason: 'OneBot source or binding is not enabled.' }
    }
    const key = `${OWNER}:${this.config.selfId}:${ref.id}`
    const host = this.ctx.im.sessions
    const already = host.deliveredTo(key, message.key)
    if (already) return { kind: 'handled', by: OWNER, sessions: [already] }
    const known = host.get(key)
    if (known && (!this.writable(known, chat)
      || (this.ctx.agents.get(known.sessionId) && !this.ctx.im.agentHost.live(known.sessionId)))) {
      return { kind: 'ignored', reason: 'OneBot session is bound elsewhere or already open in another host.' }
    }
    const { agentPreset, cwd, model, provider } = this.config
    const { sessionId } = await host.ensure({
      key, owner: OWNER, composition: { agentPreset, cwd, model, provider, restrict: { allow: [] } },
      bindings: [{ chat, writable: true }], output: 'none',
    })
    if (this.closed) return { kind: 'ignored' }
    const { promise, resolve } = Promise.withResolvers<Reply | undefined>()
    const pending: PendingTurn = { messageId: deliveryMessageId(sessionId, message.key), otherClaims: new Set(), resolve }
    this.pending.set(sessionId, pending)
    const timeout = setTimeout(resolve, this.config.turnTimeoutMs)
    try {
      this.ctx.emit('xingyao/message-attribution', {
        sessionId,
        messageId: pending.messageId,
        attribution: {
          kind: 'external',
          identity: {
            channel: 'onebot11',
            accountId: this.config.selfId,
            externalUserId: message.sender.id,
          },
        },
      })
      await event.deliver(sessionId, { mode: 'followup' })
      const reply = await promise
      if (reply && !this.closed) await this.publish(chat, message.key, sessionId, reply)
      return { kind: 'handled', by: OWNER, sessions: [sessionId] }
    } finally {
      clearTimeout(timeout)
      this.pending.delete(sessionId)
    }
  }

  private async publish(chat: ImChatKey, input: string, id: SessionId, reply: Reply): Promise<void> {
    try {
      if (!await this.ctx.sessions.flush(reply.session) || this.closed || !this.writable(this.ctx.im.sessions.get(id), chat)) return
      const result = await this.ctx.im.send(chat, h.text(reply.text), { session: id, operationId: `${OWNER}:${id}:${input}` })
      if (result.status !== 'confirmed') this.ctx.logger.warn('OneBot reply status: %s.', result.status)
    } catch {
      this.ctx.logger.warn('OneBot reply could not be published.')
    }
  }
}

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { PlatformError } from '@deepseek-ai/cordis-plugin-im-core'
import WebSocket, { WebSocketServer } from 'ws'
import { accountId, type OneBotConfig } from './config.ts'
import { object } from './protocol.ts'

interface Connection { socket: WebSocket; alive: boolean }
interface Request {
  connection: Connection
  timer: ReturnType<typeof setTimeout>
  resolve: (data: unknown) => void
  reject: (error: PlatformError) => void
}

type Options = Pick<OneBotConfig, 'host' | 'port' | 'path' | 'selfId' | 'accessToken' | 'rpcTimeoutMs'>
const MAX_EVENT_FRAME_BYTES = 64 * 1024
const MAX_RPC_FRAME_BYTES = 8 * 1024 * 1024
const MAX_PENDING_REQUESTS = 32
const MAX_QUEUED_EVENTS = 64
const fingerprint = (value: string): Buffer => createHash('sha256').update(value).digest()

/** Loopback OneBot Universal endpoint. SnowLuma owns outbound reconnect attempts. */
export class ReverseWebSocket {
  private current: Connection | undefined
  private listening = false
  private lastMessageAt: number | undefined
  private server: WebSocketServer | undefined
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private readonly pending = new Map<string, Request>()
  private readonly chatQueues = new Map<string, { connection: Connection; event: Record<string, unknown> }[]>()
  private readonly drainTasks = new Map<string, Promise<void>>()
  private queuedCount = 0

  constructor(
    private readonly options: Options,
    private readonly onEvent: (event: Record<string, unknown>) => Promise<void>,
    private readonly onOnline: (online: boolean) => void,
    private readonly warn: (message: string) => void,
    private readonly verifier?: string,
  ) {}

  status() {
    const connected = this.current?.socket.readyState === WebSocket.OPEN
    return { listening: this.listening, connected, selfId: connected ? this.options.selfId : null,
      lastMessageAt: this.lastMessageAt === undefined ? null : new Date(this.lastMessageAt).toISOString() }
  }

  async start(): Promise<number> {
    const token = this.verifier === undefined ? fingerprint(`Bearer ${this.options.accessToken}`) : Buffer.from(this.verifier, 'hex')
    const server = new WebSocketServer({
      host: this.options.host, port: this.options.port, maxPayload: MAX_RPC_FRAME_BYTES, perMessageDeflate: false,
      verifyClient: ({ req }, done) => {
        const authorization = req.headers.authorization
        if (req.url !== this.options.path) return done(false, 404)
        if (typeof authorization !== 'string' || !timingSafeEqual(fingerprint(authorization), token)) return done(false, 401)
        if (req.headers['x-self-id'] !== this.options.selfId || req.headers['x-client-role'] !== 'Universal') return done(false, 403)
        done(true)
      },
    })
    this.server = server
    server.on('connection', socket => this.connect(socket))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.once('listening', () => {
        server.off('error', reject)
        server.on('error', () => this.warn('OneBot listener error.'))
        resolve()
      })
    })
    this.listening = true
    server.once('close', () => { this.listening = false })
    this.heartbeat = setInterval(() => {
      const connection = this.current
      if (connection === undefined) return
      if (!connection.alive) return connection.socket.terminate()
      connection.alive = false
      connection.socket.ping()
    }, 30_000)
    this.heartbeat.unref()
    return (server.address() as AddressInfo).port
  }

  async close(): Promise<void> {
    this.listening = false
    clearInterval(this.heartbeat)
    const server = this.server
    this.server = undefined
    const connection = this.current
    if (connection) this.disconnect(connection)
    this.chatQueues.clear()
    this.queuedCount = 0
    if (server) {
      for (const socket of server.clients) socket.terminate()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
    await Promise.allSettled([...this.drainTasks.values()])
  }

  /** One non-retriable publication attempt. Exceptions after write are delivery-uncertain. */
  request(action: string, params: object): Promise<unknown> {
    const connection = this.current
    if (connection?.socket.readyState !== WebSocket.OPEN || this.pending.size >= MAX_PENDING_REQUESTS) {
      return Promise.reject(new PlatformError('fatal', 'OneBot unavailable or RPC capacity exceeded.', { published: 'no' }))
    }
    const echo = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(echo, 'OneBot API response timed out.'), this.options.rpcTimeoutMs)
      this.pending.set(echo, { connection, timer, resolve, reject })
      try {
        connection.socket.send(JSON.stringify({ action, params, echo }), (error) => {
          if (error) this.fail(echo, 'OneBot could not confirm API write.')
        })
      } catch {
        this.fail(echo, 'OneBot could not confirm API write.')
      }
    })
  }

  private fail(echo: string, message: string): void {
    this.take(echo)?.reject(new PlatformError('fatal', message))
  }

  private take(echo: string): Request | undefined {
    const request = this.pending.get(echo)
    if (request) {
      this.pending.delete(echo)
      clearTimeout(request.timer)
    }
    return request
  }

  private connect(socket: WebSocket): void {
    const previous = this.current
    if (previous) {
      this.disconnect(previous)
      previous.socket.terminate()
    }
    const connection = { socket, alive: true }
    this.current = connection
    socket.on('pong', () => { connection.alive = true })
    socket.on('error', (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
        // Let ws finish transmitting its 1009 (Message Too Big) close frame instead of hard-terminating into 1006.
        this.disconnect(connection)
        return
      }
      socket.terminate()
    })
    socket.once('close', () => this.disconnect(connection))
    socket.on('message', (data, binary) => {
      if (this.current !== connection || binary) return
      const byteLength = Buffer.isBuffer(data)
        ? data.length
        : Array.isArray(data)
          ? data.reduce((sum, chunk) => sum + chunk.length, 0)
          : data.byteLength
      let frame: Record<string, unknown> | undefined
      try { frame = object(JSON.parse(data.toString())) } catch { return }
      if (!frame) return
      if (typeof frame.echo === 'string') {
        const request = this.pending.get(frame.echo)
        if (request?.connection !== connection) return
        this.take(frame.echo)
        if (frame.status === 'ok' && frame.retcode === 0) request.resolve(frame.data)
        else if (frame.status === 'failed' && typeof frame.retcode === 'number' && frame.retcode !== 0) {
          request.reject(new PlatformError('fatal', 'OneBot rejected the API request.', { code: frame.retcode, published: 'no' }))
        } else request.reject(new PlatformError('fatal', 'OneBot returned an invalid API receipt.'))
        return
      }
      if (byteLength > MAX_EVENT_FRAME_BYTES) {
        this.warn('OneBot inbound event exceeded 64 KiB frame limit. Closing client with 1009.')
        socket.close(1009, 'Inbound event frame too large')
        this.disconnect(connection)
        return
      }
      if (frame.post_type !== 'message' || accountId(frame.self_id) !== this.options.selfId) return
      this.lastMessageAt = Date.now()
      if (this.queuedCount >= MAX_QUEUED_EVENTS) {
        this.warn('OneBot receive queue overflow. Reconnecting client.')
        socket.close(1013)
        this.disconnect(connection)
        return
      }
      const chatKey = frame.message_type === 'group' && frame.group_id !== undefined
        ? `group:${String(frame.group_id)}`
        : frame.user_id !== undefined
          ? `private:${String(frame.user_id)}`
          : 'default'
      let queue = this.chatQueues.get(chatKey)
      if (queue === undefined) {
        queue = []
        this.chatQueues.set(chatKey, queue)
      }
      queue.push({ connection, event: frame })
      this.queuedCount += 1
      if (!this.drainTasks.has(chatKey)) {
        const task = this.drainChat(chatKey)
        this.drainTasks.set(chatKey, task)
      }
    })
    this.onOnline(true)
  }

  private disconnect(connection: Connection): void {
    if (this.current !== connection) return
    this.current = undefined
    this.chatQueues.clear()
    this.queuedCount = 0
    for (const [id, request] of this.pending) {
      if (request.connection === connection) this.fail(id, 'OneBot disconnected before API acknowledgement.')
    }
    this.onOnline(false)
  }

  private async drainChat(chatKey: string): Promise<void> {
    // Yield so inbound frame handling stays non-blocking across independent chats.
    await Promise.resolve()
    try {
      while (true) {
        const queue = this.chatQueues.get(chatKey)
        const item = queue?.shift()
        if (item === undefined) {
          this.chatQueues.delete(chatKey)
          break
        }
        this.queuedCount = Math.max(0, this.queuedCount - 1)
        if (item.connection !== this.current) continue
        try { await this.onEvent(item.event) } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          this.warn(`OneBot event could not enter IM intake: ${detail.slice(0, 160)}`)
        }
      }
    } finally {
      this.drainTasks.delete(chatKey)
      const remaining = this.chatQueues.get(chatKey)
      if (remaining !== undefined && remaining.length > 0 && this.current !== undefined) {
        this.drainTasks.set(chatKey, this.drainChat(chatKey))
      }
    }
  }
}

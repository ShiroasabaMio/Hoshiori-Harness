/** Race only the opening of model streams. A single winner supplies the Agent's response. */
import type { LlmFailure, LlmStreamDispatch, LlmStreamRoute, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { OneBotConfig } from './config.ts'

const COOLDOWN_MS = 5 * 60_000
const key = ({ provider, model }: LlmStreamRoute) => JSON.stringify([provider, model])
type Finish = Extract<StreamChunk, { type: 'finish' }>
type Opening = { kind: 'ready'; chunks: StreamChunk[] } | { kind: 'failed'; finish: Finish }
type Attempt = {
  route: LlmStreamRoute
  abort: AbortController
  iterator: AsyncIterator<StreamChunk>
}

function failed(failure: LlmFailure, aborted = false): Finish {
  return { type: 'finish', reason: { kind: aborted ? 'aborted' : 'error', failure } }
}

function effective(chunk: StreamChunk): boolean {
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta': return chunk.text.length > 0
    case 'tool-call-delta': return true
    case 'block-end':
      return chunk.block.type !== 'text' && chunk.block.type !== 'reasoning' || chunk.block.text.length > 0
    case 'block-start':
    case 'usage':
    case 'finish': return false
  }
}

async function opening(attempt: Attempt): Promise<Opening> {
  const chunks: StreamChunk[] = []
  try {
    while (chunks.length < 256) {
      const read = await attempt.iterator.next()
      if (read.done) break
      const chunk = read.value
      if (chunk.type === 'finish') {
        const finish = chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted'
          ? chunk : failed({ code: 'EMPTY_RESPONSE', message: 'Model stream completed before producing content.' })
        return { kind: 'failed', finish }
      }
      chunks.push(chunk)
      if (effective(chunk)) return { kind: 'ready', chunks }
    }
  } catch (error) {
    return { kind: 'failed', finish: failed({ code: 'TRANSPORT', message: error instanceof Error ? error.message : String(error) }) }
  }
  return { kind: 'failed', finish: failed({ code: 'TRANSPORT', message: 'Model stream produced no response.' }) }
}

/** In-memory failure counters for one mounted QQ account. */
export class RouteHealth {
  private readonly failures = new Map<string, { count: number; until: number }>()

  /** @param route - Route to check against the current cooldown. */
  isCooling(route: LlmStreamRoute): boolean {
    const id = key(route)
    const state = this.failures.get(id)
    if (state === undefined || state.until === 0) return false
    if (state.until > Date.now()) return true
    this.failures.delete(id)
    return false
  }

  /** @param route - Route that completed. @param finish - Terminal provider outcome. */
  record(route: LlmStreamRoute, finish: Finish): void {
    const { reason } = finish
    if (reason.kind === 'aborted') return
    const id = key(route)
    const failure = reason.kind === 'error' ? reason.failure : undefined
    if (failure === undefined || !(failure.code === 'TIMEOUT' || failure.code === 'TRANSPORT'
      || failure.code === 'SERVER' || (failure.status ?? 0) >= 500 && (failure.status ?? 0) <= 599)) {
      this.failures.delete(id)
      return
    }
    if (this.isCooling(route)) return
    const count = (this.failures.get(id)?.count ?? 0) + 1
    this.failures.set(id, { count, until: count >= 2 ? Date.now() + COOLDOWN_MS : 0 })
  }
}

type Event = { kind: 'start-backup' | 'cancel' }
  | { kind: 'opening'; attempt: Attempt; result: Opening }

/**
 * Open a primary stream and start at most one concurrent backup after the delay.
 * @param dispatch - The transport for this Agent request.
 * @param primary - Configured first route.
 * @param policy - Delay and ordered backup routes captured at request start.
 * @param health - Mounted account's route cooldowns.
 * @param signal - Request cancellation, forwarded to every started attempt.
 * @param onWinner - Record which route supplied the emitted stream.
 * @returns Only the winning provider stream.
 */
export async function* hedgeStream(
  dispatch: LlmStreamDispatch,
  primary: LlmStreamRoute,
  policy: OneBotConfig['hedging'],
  health: RouteHealth,
  signal: AbortSignal | undefined,
  onWinner: (winner: LlmStreamRoute, started: readonly LlmStreamRoute[]) => void,
): AsyncGenerator<StreamChunk> {
  const backupRoutes = policy.backups.filter(route => key(route) !== key(primary) && !health.isCooling(route))
  const first = health.isCooling(primary) && backupRoutes.length > 0 ? backupRoutes.shift() ?? primary : primary
  if (policy.backups.length === 0) backupRoutes.push(primary)
  const pending = new Map<Attempt, Promise<Event>>()
  const started: LlmStreamRoute[] = []
  const start = (route: LlmStreamRoute): Attempt => {
    const abort = new AbortController()
    const linked = signal === undefined ? abort.signal : AbortSignal.any([abort.signal, signal])
    const attempt = { route, abort, iterator: dispatch(route, linked)[Symbol.asyncIterator]() }
    pending.set(attempt, opening(attempt).then(result => ({ kind: 'opening', attempt, result })))
    started.push(route)
    return attempt
  }
  const stop = (attempt: Attempt): void => {
    attempt.abort.abort()
    void attempt.iterator.return?.().catch(() => undefined)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let delay: Promise<Event> | undefined = new Promise((resolve) => {
    timer = setTimeout(() => { resolve({ kind: 'start-backup' }) }, policy.waitSeconds * 1000)
  })
  const cancellation = Promise.withResolvers<Event>()
  const cancel = (): void => { cancellation.resolve({ kind: 'cancel' }) }
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  let winner: Attempt | undefined
  let firstFailure: Finish | undefined
  try {
    if (signal?.aborted) {
      yield failed({ code: 'ABORTED', message: 'Model request cancelled.' }, true)
      return
    }
    const primaryAttempt = start(first)
    while (pending.size > 0) {
      const event = await Promise.race([
        cancellation.promise,
        ...pending.values(),
        ...(delay === undefined ? [] : [delay]),
      ])
      if (event.kind === 'cancel') {
        yield failed({ code: 'ABORTED', message: 'Model request cancelled.' }, true)
        return
      }
      if (event.kind === 'start-backup') {
        delay = undefined
        const route = backupRoutes.shift()
        if (route !== undefined) start(route)
        continue
      }
      if (event.kind !== 'opening') continue
      const { attempt, result } = event
      pending.delete(attempt)
      if (result.kind === 'failed') {
        stop(attempt)
        health.record(attempt.route, result.finish)
        firstFailure ??= result.finish
        if (attempt !== primaryAttempt || pending.size === 0) {
          clearTimeout(timer)
          delay = undefined
          const route = backupRoutes.shift()
          if (route !== undefined) start(route)
        }
        continue
      }
      winner = attempt
      for (const loser of pending.keys()) stop(loser)
      pending.clear()
      onWinner(winner.route, started)
      const alternate = key(winner.route) !== key(primary)
      for (const chunk of result.chunks) {
        if (chunk.type === 'finish') health.record(winner.route, chunk)
        yield alternate && chunk.type === 'finish' ? { type: 'finish', reason: chunk.reason } : chunk
        if (chunk.type === 'finish') return
      }
      while (true) {
        const read = await winner.iterator.next()
        if (read.done) return
        const chunk = read.value
        if (chunk.type === 'finish') health.record(winner.route, chunk)
        yield alternate && chunk.type === 'finish' ? { type: 'finish', reason: chunk.reason } : chunk
        if (chunk.type === 'finish') return
      }
    }
    yield firstFailure ?? failed({ code: 'TRANSPORT', message: 'No model route completed.' })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    for (const attempt of pending.keys()) stop(attempt)
    if (winner !== undefined) stop(winner)
  }
}

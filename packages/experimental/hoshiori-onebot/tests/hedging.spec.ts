import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LlmStreamDispatch, LlmStreamRoute, StreamChunk } from '@deepseek-ai/dsh-llm'
import { hedgeStream, RouteHealth } from '../src/hedging.ts'

const main = { provider: 'main', model: 'chat' }
const backup = { provider: 'backup', model: 'chat' }
const last = { provider: 'last', model: 'chat' }
const timeout = { type: 'finish', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'fixture timeout' } } } as const
const success = { type: 'finish', reason: { kind: 'stop' } } as const

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

async function untilAbort(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) throw new Error('Missing attempt signal')
  if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
}

function run(dispatch: LlmStreamDispatch, backups: LlmStreamRoute[] = [], health = new RouteHealth()) {
  const winner = vi.fn()
  const chunks = collect(hedgeStream(dispatch, main, { enabled: true, waitSeconds: 20, backups }, health, undefined, winner))
  return { winner, chunks }
}

afterEach(() => vi.useRealTimers())

describe('QQ first-response hedging', () => {
  it('commits immediately to primary reasoning and leaves backups unused', async () => {
    vi.useFakeTimers()
    const dispatch = vi.fn<LlmStreamDispatch>(async function* () {
      yield { type: 'reasoning-delta', index: 0, text: 'Thinking' }
      yield success
    })
    const { chunks, winner } = run(dispatch, [backup])
    expect(await chunks).toEqual([{ type: 'reasoning-delta', index: 0, text: 'Thinking' }, success])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(winner).toHaveBeenCalledWith(main, [main])
  })

  it('opens one fresh connection to the primary when the original stalls without backups', async () => {
    vi.useFakeTimers()
    let opens = 0
    const dispatch = vi.fn<LlmStreamDispatch>(async function* (_route, signal) {
      if (++opens === 1) {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: '' }
        await untilAbort(signal)
        return
      }
      yield { type: 'text-delta', index: 0, text: 'only the new connection' }
      yield success
    })
    const { chunks } = run(dispatch)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(dispatch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await chunks).toEqual([{ type: 'text-delta', index: 0, text: 'only the new connection' }, success])
    expect(dispatch.mock.calls.map(([route]) => route)).toEqual([main, main])
    expect(dispatch.mock.calls[0]?.[1]?.aborted).toBe(true)
  })

  it('advances past a failed backup and uses one stream after the first effective chunk', async () => {
    vi.useFakeTimers()
    const dispatch = vi.fn<LlmStreamDispatch>(async function* (route, signal) {
      if (route === main) {
        await untilAbort(signal)
        yield { type: 'text-delta', index: 0, text: 'late primary' }
      } else if (route === backup) {
        yield timeout
      } else {
        yield { type: 'text-delta', index: 0, text: 'last backup' }
        yield success
      }
    })
    const { chunks, winner } = run(dispatch, [backup, last])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await chunks).toEqual([{ type: 'text-delta', index: 0, text: 'last backup' }, success])
    expect(dispatch.mock.calls.map(([route]) => route)).toEqual([main, backup, last])
    expect(dispatch.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(winner).toHaveBeenCalledExactlyOnceWith(last, [main, backup, last])
  })

  it('skips a primary after two consecutive transport failures and restores it after five minutes', async () => {
    vi.useFakeTimers()
    const health = new RouteHealth()
    const dispatch = vi.fn<LlmStreamDispatch>(async function* (route) {
      if (route === main) yield timeout
      else {
        yield { type: 'text-delta', index: 0, text: 'backup' }
        yield success
      }
    })
    await run(dispatch, [backup], health).chunks
    await run(dispatch, [backup], health).chunks
    dispatch.mockClear()
    await run(dispatch, [backup], health).chunks
    expect(dispatch.mock.calls.map(([route]) => route)).toEqual([backup])
    vi.setSystemTime(Date.now() + 300_000)
    dispatch.mockClear()
    await run(dispatch, [backup], health).chunks
    expect(dispatch.mock.calls.map(([route]) => route)).toEqual([main, backup])
  })
})

/** HTTP API for Hoshiori OneBot Protocol Bridge (`/api/hoshiori/onebot-bridge/*`). */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { ZodError, z } from 'zod'
import { bridgeConfigPatchSchema, bridgePresetSchema } from './store.ts'
import type HoshioriOneBotBridgeService from './index.ts'

const BASE = '/api/hoshiori/onebot-bridge'
const jsonHeaders = { 'Cache-Control': 'no-store' }

const launchInput = z.strictObject({
  force: z.boolean().optional(),
})

const presetInput = z.strictObject({
  preset: bridgePresetSchema,
})

function failure(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: jsonHeaders })
}

export function registerOneBotBridgeApi(
  ctx: Context,
  connection: HostConnectionHandle,
  service: HoshioriOneBotBridgeService,
): void {
  const route = (suffix: string, methods: ConnectionFetchMethod[], handle: (request: Request) => unknown) => {
    connection.fetch.register({
      path: `${BASE}/${suffix}`,
      methods,
      requestBody: 'buffered',
      async fetch(request) {
        if (request.method === 'POST' && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          return failure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
        }
        try {
          const result = await handle(request)
          return Response.json({ ok: true, data: result }, { headers: jsonHeaders })
        } catch (error) {
          if (error instanceof ZodError) {
            return failure(400, 'INVALID_INPUT', error.issues[0]?.message ?? 'Invalid input.')
          }
          ctx.logger.warn('Hoshiori OneBot bridge API request failed: %s', String(error))
          return failure(500, 'BRIDGE_ERROR', error instanceof Error ? error.message : 'Bridge operation failed.')
        }
      },
    })
  }

  route('status', ['GET'], () => service.getStatus())

  route('config', ['POST'], async (request) => {
    const patch = bridgeConfigPatchSchema.parse(await request.json())
    return service.updateConfig(patch)
  })

  route('preset', ['POST'], async (request) => {
    const { preset } = presetInput.parse(await request.json())
    return service.applyPreset(preset)
  })

  route('launch', ['POST'], async (request) => {
    const body = await request.text()
    const parsed = body.trim().length > 0 ? launchInput.parse(JSON.parse(body)) : {}
    return service.launch(parsed)
  })

  route('logs', ['GET'], (request) => {
    const url = new URL(request.url)
    const rawLimit = Number(url.searchParams.get('limit') ?? '60')
    return service.getLogs(Number.isFinite(rawLimit) ? rawLimit : 60)
  })
}

/** HTTP API for Hoshiori Meme Pack Manager (`/api/hoshiori/memes/*`). */

import { readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { ZodError, z } from 'zod'
import { memeSettingsPatchSchema } from './pack-store.ts'
import type HoshioriMemesService from './index.ts'

const BASE = '/api/hoshiori/memes'
const jsonHeaders = { 'Cache-Control': 'no-store' }

const packToggleInput = z.strictObject({
  packId: z.string().trim().min(1).max(128),
  enabled: z.boolean(),
})

function failure(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: jsonHeaders })
}

export function registerMemesApi(
  ctx: Context,
  connection: HostConnectionHandle,
  service: HoshioriMemesService,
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
          if (result instanceof Response) return result
          return Response.json({ ok: true, data: result }, { headers: jsonHeaders })
        } catch (error) {
          if (error instanceof ZodError) {
            return failure(400, 'INVALID_INPUT', error.issues[0]?.message ?? 'Invalid input.')
          }
          ctx.logger.warn('Hoshiori memes API request failed: %s', String(error))
          return failure(500, 'MEMES_ERROR', error instanceof Error ? error.message : 'Memes operation failed.')
        }
      },
    })
  }

  route('overview', ['GET'], () => service.getOverview())

  route('settings', ['POST'], async (request) => {
    const patch = memeSettingsPatchSchema.parse(await request.json())
    await service.updateSettings(patch)
    return service.getOverview()
  })

  route('pack-toggle', ['POST'], async (request) => {
    const { packId, enabled } = packToggleInput.parse(await request.json())
    await service.setPackEnabled(packId, enabled)
    return service.getOverview()
  })

  route('reload', ['POST'], async () => {
    await service.reload()
    return service.getOverview()
  })

  route('pack-items', ['GET'], (request) => {
    const url = new URL(request.url)
    const packId = url.searchParams.get('packId') ?? ''
    const category = url.searchParams.get('category') ?? undefined
    const rawLimit = Number(url.searchParams.get('limit') ?? '80')
    return service.listPackItems(packId, category, Number.isFinite(rawLimit) ? rawLimit : 80)
  })

  route('asset', ['GET'], async (request) => {
    const url = new URL(request.url)
    const packId = url.searchParams.get('packId') ?? ''
    const rel = url.searchParams.get('rel') ?? ''
    const resolved = await service.resolveAsset(packId, rel)
    if (resolved === undefined) return failure(404, 'ASSET_NOT_FOUND', 'Meme asset not found.')
    const data = await readFile(resolved.absPath)
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': resolved.mimeType,
        'Cache-Control': 'private, max-age=3600',
      },
    })
  })
}

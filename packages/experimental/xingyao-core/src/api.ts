/** HTTP entry points for Xingyao identity and relationship settings. */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { ZodError } from 'zod'
import { identityInput, relationInput } from './domains.ts'
import type XingyaoService from './index.ts'

const BASE = '/api/hoshiori/xingyao'
const headers = { 'Cache-Control': 'no-store' }

function failure(status: number, code: string, message: string, field: string | null = null): Response {
  return Response.json({ ok: false, error: { code, message, field } }, { status, headers })
}

/**
 * Register Xingyao settings routes on the caller-scoped host connection.
 * @param ctx - Context that owns the route registrations.
 * @param connection - Host connection read from that context.
 * @param service - Active Xingyao service.
 */
export function registerXingyaoApi(ctx: Context, connection: HostConnectionHandle, service: XingyaoService): void {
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
          return Response.json({ ok: true, data: await handle(request) }, { headers })
        } catch (error) {
          if (error instanceof ZodError) {
            const issue = error.issues[0]
            return failure(400, 'INVALID_INPUT', issue?.message ?? 'Invalid request fields.', issue?.path.join('.') || null)
          }
          if (error instanceof SyntaxError) return failure(400, 'INVALID_JSON', 'Expected a JSON request body.')
          ctx.logger.warn(`Xingyao settings request failed: ${String(error)}`)
          return failure(503, 'XINGYAO_UNAVAILABLE', 'Xingyao settings are unavailable.')
        }
      },
    })
  }
  route('status', ['GET'], () => service.getStatus())
  route('identity', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.getIdentity()
    : service.updateIdentity(identityInput.parse(await request.json())))
  route('relations', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.listRelations()
    : service.bindRelation(relationInput.parse(await request.json())))
}

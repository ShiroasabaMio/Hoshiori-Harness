/** Operator routes for Xingyao memory management. */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { DomainError } from '@deepseek-ai/dsh-storage-domain'
import { z, ZodError } from 'zod'
import { memoryId, memoryInput, memoryQuery } from './domain.ts'
import type XingyaoMemoryService from './index.ts'

const headers = { 'Cache-Control': 'no-store' }
const deleteQuery = z.strictObject({ id: memoryId })

function failure(status: number, code: string, message: string, field: string | null = null): Response {
  return Response.json({ ok: false, error: { code, message, field } }, { status, headers })
}

/**
 * Register memory management on the operator's host connection.
 * @param ctx - Context owning the route and logger.
 * @param connection - Caller-scoped host connection.
 * @param service - Active memory service.
 * @returns No value. The connection owns route disposal for the caller.
 */
export function registerXingyaoMemoryApi(
  ctx: Context,
  connection: HostConnectionHandle,
  service: XingyaoMemoryService,
): void {
  connection.fetch.register({
    path: '/api/hoshiori/xingyao/memories',
    // The exact-route registry and carrier accept DELETE; the published method union omits it.
    methods: ['GET', 'POST', 'DELETE' as ConnectionFetchMethod],
    requestBody: 'buffered',
    async fetch(request) {
      const query = new URL(request.url).searchParams
      for (const key of query.keys()) {
        if (query.getAll(key).length > 1 || request.method === 'POST') {
          return failure(400, 'INVALID_INPUT', 'Unexpected or repeated query parameter.', key)
        }
      }
      if (request.method === 'POST'
        && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return failure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
      }
      try {
        const params = Object.fromEntries(query)
        let data
        switch (request.method) {
          case 'GET':
            data = service.listMemories(memoryQuery.parse(params))
            break
          case 'POST':
            data = await service.saveMemory(memoryInput.parse(await request.json()))
            break
          case 'DELETE':
            data = await service.deleteMemory(deleteQuery.parse(params).id)
            break
          default:
            return failure(405, 'METHOD_NOT_ALLOWED', 'Use GET, POST or DELETE.')
        }
        return Response.json({ ok: true, data }, { headers })
      } catch (error) {
        if (error instanceof ZodError) {
          const issue = error.issues[0]
          const field = issue?.path.join('.') || (issue?.code === 'unrecognized_keys' ? issue.keys[0] : undefined)
          return failure(400, 'INVALID_INPUT', issue?.message ?? 'Invalid request fields.', field)
        }
        if (error instanceof SyntaxError) return failure(400, 'INVALID_JSON', 'Expected a JSON request body.')
        if (error instanceof DomainError && error.code === 'missing-key') {
          return failure(404, 'MEMORY_NOT_FOUND', 'The requested memory does not exist.', 'id')
        }
        ctx.logger.warn('Xingyao memory management request failed.')
        return failure(503, 'XINGYAO_MEMORY_UNAVAILABLE', 'Xingyao memory is unavailable.')
      }
    },
  })
}

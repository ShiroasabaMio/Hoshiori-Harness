/** Operator routes for Xingyao memory management. */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { DomainError } from '@deepseek-ai/dsh-storage-domain'
import { z, ZodError } from 'zod'
import { memoryId, memoryInput, memoryQuery, memorySettingsPatch } from './domain.ts'
import { ragConfigPatchSchema } from './rag.ts'
import { MemoryWriteConflict, type default as XingyaoMemoryService } from './index.ts'
import { migrationInput } from './migration.ts'

const headers = { 'Cache-Control': 'no-store' }
const deleteQuery = z.strictObject({ id: memoryId, expectedRevision: z.string().regex(/^\d{1,15}$/u).transform(Number).optional() })
const ragActionInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), config: ragConfigPatchSchema }),
  z.strictObject({ action: z.literal('test') }),
  z.strictObject({ action: z.literal('reindex') }),
])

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
          case 'POST': {
            const input = memoryInput.parse(await request.json())
            if (service.unified && (input.id === undefined ? input.requestId === undefined : input.expectedRevision === undefined)) {
              return failure(428, 'WRITE_PRECONDITION_REQUIRED', 'Include a request ID for creation or the displayed revision for updates.')
            }
            data = await service.saveMemory(input)
            break
          }
          case 'DELETE': {
            const { id, expectedRevision } = deleteQuery.parse(params)
            if (service.unified && expectedRevision === undefined) return failure(428, 'WRITE_PRECONDITION_REQUIRED', 'Include the displayed revision.')
            data = await service.deleteMemory(id, expectedRevision)
            break
          }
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
        if (error instanceof MemoryWriteConflict) return failure(409, 'MEMORY_CONFLICT', error.message)
        if (error instanceof DomainError && error.code === 'missing-key') {
          return failure(404, 'MEMORY_NOT_FOUND', 'The requested memory does not exist.', 'id')
        }
        ctx.logger.warn('Xingyao memory management request failed.')
        return failure(503, 'XINGYAO_MEMORY_UNAVAILABLE', 'Xingyao memory is unavailable.')
      }
    },
  })

  connection.fetch.register({
    // The exact Fetch router permits only authenticated owner principals.
    path: '/api/hoshiori/xingyao/memory/v1/migration',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return failure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
      }
      try {
        const input = migrationInput.parse(await request.json())
        const data = input.action === 'preview'
          ? service.previewMigration(input.records, input.skipped)
          : input.fingerprint
            ? await service.applyMigration(input.records, input.skipped, input.fingerprint)
            : null
        if (data === null) return failure(428, 'PREVIEW_REQUIRED', 'Preview the input before applying it.')
        return Response.json({ ok: true, data }, { headers })
      } catch (error) {
        if (error instanceof MemoryWriteConflict) return failure(409, 'MIGRATION_CONFLICT', error.message)
        if (error instanceof SyntaxError || error instanceof ZodError) return failure(400, 'INVALID_INPUT', 'Invalid normalized migration input.')
        ctx.logger.warn('Xingyao memory migration request failed.')
        return failure(503, 'MIGRATION_UNAVAILABLE', 'Migration unavailable; preview again before retrying.')
      }
    },
  })

  connection.fetch.register({
    path: '/api/hoshiori/xingyao/memory-settings',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method === 'POST'
        && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return failure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
      }
      try {
        const data = request.method === 'GET'
          ? service.getSettings()
          : await service.updateSettings(memorySettingsPatch.parse(await request.json()))
        return Response.json({ ok: true, data }, { headers })
      } catch (error) {
        if (error instanceof ZodError) {
          const issue = error.issues[0]
          const field = issue?.path.join('.') || (issue?.code === 'unrecognized_keys' ? issue.keys[0] : undefined)
          return failure(400, 'INVALID_INPUT', issue?.message ?? 'Invalid settings fields.', field)
        }
        if (error instanceof SyntaxError) return failure(400, 'INVALID_JSON', 'Expected a JSON request body.')
        ctx.logger.warn('Xingyao memory settings request failed.')
        return failure(503, 'XINGYAO_MEMORY_UNAVAILABLE', 'Xingyao memory settings are unavailable.')
      }
    },
  })

  connection.fetch.register({
    path: '/api/hoshiori/xingyao/rag',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method === 'POST'
        && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return failure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
      }
      try {
        if (request.method === 'GET') {
          return Response.json({ ok: true, data: service.getRagStatus() }, { headers })
        }
        const parsed = ragActionInput.parse(await request.json())
        if (parsed.action === 'save') {
          const data = await service.updateRagConfig(parsed.config)
          return Response.json({ ok: true, data }, { headers })
        }
        if (parsed.action === 'test') {
          const data = await service.testRagConnection()
          return Response.json({ ok: true, data }, { headers })
        }
        const data = await service.reindexRagVectors()
        return Response.json({ ok: true, data }, { headers })
      } catch (error) {
        if (error instanceof ZodError) {
          const issue = error.issues[0]
          return failure(400, 'INVALID_INPUT', issue?.message ?? 'Invalid RAG request.', issue?.path.join('.') || null)
        }
        if (error instanceof SyntaxError) return failure(400, 'INVALID_JSON', 'Expected a JSON request body.')
        return failure(500, 'RAG_ERROR', error instanceof Error ? error.message : 'RAG operation failed.')
      }
    },
  })
}

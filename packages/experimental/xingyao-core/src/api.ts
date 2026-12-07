/** HTTP entry points for Xingyao identity and relationship settings. */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { ZodError, z } from 'zod'
import { identityInput, moduleLayoutInput, personaPresetActionInput, relationInput, sessionRouteActionInput } from './domains.ts'
import type { RuntimeLogLevel } from './diagnostics.ts'
import type XingyaoService from './index.ts'
import { createModuleUsage } from './module-usage.ts'
import type {} from '@deepseek-ai/dsh-app-boot'

const clearActionInput = z.strictObject({ action: z.literal('clear') })
const apiPingInput = z.strictObject({
  targets: z.array(z.strictObject({
    provider: z.string().trim().min(1).max(128),
    model: z.string().trim().min(1).max(128),
  })).min(1).max(10),
  timeoutMs: z.union([z.literal(0), z.number().int().min(1_000).max(600_000)]).optional(),
})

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
  const profile = ctx.get('profileContext')
  if (profile !== undefined) route('module-usage', ['GET'], createModuleUsage(profile))
  route('module-layout', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.getModuleLayout()
    : service.updateModuleLayout(moduleLayoutInput.parse(await request.json())))
  route('identity', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.getIdentity()
    : service.updateIdentity(identityInput.parse(await request.json())))
  route('relations', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.listRelations()
    : service.bindRelation(relationInput.parse(await request.json())))
  route('personas', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.getPersonaLibrary()
    : service.applyPersonaAction(personaPresetActionInput.parse(await request.json())))
  route('session-routes', ['GET', 'POST'], async request => request.method === 'GET'
    ? service.getSessionRoutes()
    : service.applySessionRouteAction(sessionRouteActionInput.parse(await request.json())))
  route('session-settings', ['GET'], (request) => {
    const id = z.string().min(1).max(128).parse(new URL(request.url).searchParams.get('session'))
    return service.inspectSessionSettings(brandString<SessionId>(id))
  })
  route('logs', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      clearActionInput.parse(await request.json())
      return service.clearRuntimeLogs()
    }
    const url = new URL(request.url)
    const rawLevel = url.searchParams.get('level') ?? 'all'
    const level: RuntimeLogLevel | 'all' = rawLevel === 'debug' || rawLevel === 'info' || rawLevel === 'warn' || rawLevel === 'error'
      ? rawLevel
      : 'all'
    const rawLimit = Number(url.searchParams.get('limit') ?? '300')
    const rawSinceId = url.searchParams.get('sinceId')
    const parsedSinceId = rawSinceId !== null && rawSinceId.length > 0 ? Number(rawSinceId) : undefined
    return service.getRuntimeLogs({
      level,
      source: url.searchParams.get('source') ?? undefined,
      q: url.searchParams.get('q') ?? undefined,
      limit: Number.isFinite(rawLimit) ? rawLimit : 300,
      ...(parsedSinceId !== undefined && Number.isFinite(parsedSinceId) && parsedSinceId > 0 ? { sinceId: parsedSinceId } : {}),
    })
  })
  route('telemetry', ['GET', 'POST'], async (request) => {
    if (request.method === 'POST') {
      clearActionInput.parse(await request.json())
      return service.clearTelemetry()
    }
    return service.getTelemetry()
  })
  route('api-ping', ['POST'], async (request) => {
    const parsed = apiPingInput.parse(await request.json())
    return service.pingApiTargets(parsed.targets, { timeoutMs: parsed.timeoutMs, signal: request.signal })
  })
}

/** Owner-authorized, read-only planning interface for local companion apps. */
import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { z } from 'zod'

export const planningPath = '/api/hoshiori/xingyao/memory/v1/planning-search'
const input = z.strictObject({
  query: z.string().trim().min(1).max(512),
  limit: z.number().int().min(1).max(20).default(8),
})

interface PlanningMemory {
  readonly id: string
  readonly content: string
  readonly kind: string
  readonly updatedAt: number
}

function respond(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(JSON.stringify(payload))
}

function verify(req: IncomingMessage, token: string): boolean {
  const supplied = Buffer.from(req.headers.authorization ?? '')
  const expected = Buffer.from('Bearer ' + token)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

export function createPlanningMemoryServer(token: string, search: (query: string, limit: number) => readonly PlanningMemory[]) {
  if (!/^[a-zA-Z0-9_-]{32,256}$/u.test(token)) throw new Error('Use a random 32-256 character base64url planning token.')
  return createServer({ requestTimeout: 5_000, headersTimeout: 5_000, maxHeaderSize: 4_096 }, (req, res) => {
    void (async () => {
      if (req.url !== planningPath) return respond(res, 404, { error: 'NOT_FOUND' })
      const host = req.headers.host ?? ''
      if (req.headers.origin !== undefined || !/^127\.0\.0\.1(?::\d{1,5})?$/u.test(host)) {
        return respond(res, 403, { error: 'LOCAL_CLIENT_REQUIRED' })
      }
      if (!verify(req, token)) return respond(res, 401, { error: 'UNAUTHORIZED' })
      if (req.method !== 'POST') return respond(res, 405, { error: 'METHOD_NOT_ALLOWED' })
      if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return respond(res, 415, { error: 'EXPECTED_JSON' })
      }
      const parts: Buffer[] = []
      let length = 0
      for await (const chunk of req) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        if ((length += bytes.length) > 4_096) {
          respond(res, 413, { error: 'BODY_TOO_LARGE' })
          return
        }
        parts.push(bytes)
      }
      let parsed
      try { parsed = input.safeParse(JSON.parse(Buffer.concat(parts).toString('utf8'))) }
      catch { return respond(res, 400, { error: 'INVALID_INPUT' }) }
      if (!parsed.success) return respond(res, 400, { error: 'INVALID_INPUT' })
      const { query, limit } = parsed.data
      const items = search(query, limit)
        .slice(0, limit)
        .map(({ id, content, kind, updatedAt }) => ({ id, content: content.slice(0, 2000), kind, updatedAt }))
      respond(res, 200, { items })
    })().catch(() => { if (!res.headersSent) respond(res, 503, { error: 'MEMORY_UNAVAILABLE' }) })
  })
}

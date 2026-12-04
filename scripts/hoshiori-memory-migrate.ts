/** Run local owner-approved migration; preview is always the default. */
import { parseArgs } from 'node:util'
import { migrationInput } from '../packages/experimental/xingyao-memory/src/migration.ts'
import { readMemoryMigrationSource } from '../packages/experimental/xingyao-memory/src/migration-sources.ts'

async function main(): Promise<void> {
  const { values } = parseArgs({
    allowPositionals: false,
    options: {
      'origin': { type: 'string' },
      'dayweave-root': { type: 'string' },
      'forgotten-ledger': { type: 'string' },
      'legacy-root': { type: 'string' },
      'apply-preview': { type: 'string' },
    },
  })
  const { origin, 'dayweave-root': dayweave, 'forgotten-ledger': ledger, 'legacy-root': legacy, 'apply-preview': fingerprint } = values
  if (!origin || (!dayweave && !legacy)) throw new Error('Specify --origin and at least one of --dayweave-root and --legacy-root.')
  if (dayweave && !ledger) throw new Error('Dayweave migration requires --forgotten-ledger so stale copies cannot be revived.')
  const url = new URL(origin)
  if (url.protocol !== 'http:' || !/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(url.hostname)
     || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use only the explicit IPv4 loopback origin and port of the authorized Core.')
  }
  url.pathname = '/api/hoshiori/xingyao/memory/v1/migration'
  const cookie = process.env.HOSHIORI_MIGRATION_OWNER_COOKIE
  if (!cookie || /[\r\n]/u.test(cookie)) throw new Error('An owner session credential must be provided privately in the process environment.')
  const scans = await Promise.all([
    ...(dayweave && ledger ? [readMemoryMigrationSource('dayweave', dayweave, { dayweaveForgottenFile: ledger })] : []),
    ...(legacy ? [readMemoryMigrationSource('legacy-obsidian', legacy)] : []),
  ])
  const parsed = migrationInput.safeParse({
    action: fingerprint ? 'apply' : 'preview', ...(fingerprint ? { fingerprint } : {}),
    records: scans.flatMap(scan => scan.records), skipped: scans.reduce((sum, scan) => sum + scan.skipped, 0),
  })
  if (!parsed.success) throw new Error('Invalid normalized migration input (check source record metadata and preview fingerprint).')
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(parsed.data),
  })
  if (!response.ok) throw new Error('Core rejected migration (HTTP ' + response.status + '). Verify owner authorization or regenerate the preview.')
  const result = await response.json() as { ok?: boolean; data?: Record<string, unknown> }
  if (!result.ok || result.data === undefined) throw new Error('Invalid Core migration response.')
  // Only counts and the confirmation fingerprint; no titles, source IDs, notes, or credentials.
  const { added, duplicate, conflicts, expired, forgotten, skipped, fingerprint: approval } = result.data
  console.log(JSON.stringify({
    action: parsed.data.action, added, duplicate, conflicts, expired, forgotten, skipped,
    fingerprint: approval, skippedBySource: scans.map(scan => scan.skippedByReason),
  }, null, 2))
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error && error.name !== 'ZodError' ? error.message : 'Migration failed.')
  process.exitCode = 1
})

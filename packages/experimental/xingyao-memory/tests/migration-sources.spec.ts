import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDayweaveForgottenLedger, parseDayweaveMemory, parseLegacyObsidianMemory, readMemoryMigrationSource } from '../src/migration-sources.ts'

const instant = '2026-12-04T02:03:04.000+08:00'
const note = (fields = '', body = 'This is a synthetic memory.') => [
  '---', 'dayweave: memory', 'version: 1', 'id: pm_example_1', 'title: "Sample: title"',
  'type: fact', 'scope: private', 'status: active', 'source: edited', 'created: ' + instant,
  'updated: ' + instant, 'occurred: 2026-12-03', 'expires: 2026-12-04',
  ...(fields ? [fields] : []), '---', '', body, '',
].join('\n')
const legacy = (extra = '') => [
  '---', 'cat_memory: v1', 'id: cm_sample', 'kind: long_fact', 'topic: Sample',
  'confidence: 0.8', 'status: active', 'created_at: "' + instant + '"', 'updated_at: "' + instant + '"',
  ...(extra ? [extra] : []), '---', '# Header', '', 'Synthetic legacy body.', '> provenance',
].join('\n')

describe('read-only memory migration formats', () => {
  it('preserves Dayweave metadata and date-only expiry through the entire expiration day', () => {
    expect(parseDayweaveMemory('\uFEFF' + note().replace(/\n/gu, '\r\n'))).toEqual({
      kind: 'record',
      record: {
        source: 'dayweave', sourceId: 'pm_example_1', scope: 'owner', relationId: null,
        kind: 'semantic', sourceType: 'fact', sourceState: 'active', tags: ['dayweave', 'edited'],
        content: 'This is a synthetic memory.', topic: 'Sample: title', createdAt: Date.parse(instant),
        updatedAt: Date.parse(instant), forgotten: false, occurredOn: '2026-12-03', expiresOn: '2026-12-04',
        expiresAt: new Date(2026, 11, 5).valueOf(),
      },
    })
  })

  it('fails closed for shared scope, ambiguous fields, unsupported versions and invalid dates', () => {
    expect(parseDayweaveMemory(note().replace('scope: private', 'scope: shared'))).toEqual({ kind: 'skipped', reason: 'scope-needs-review' })
    expect(parseDayweaveMemory(note('scope: shared'))).toEqual({ kind: 'skipped', reason: 'invalid-frontmatter' })
    expect(parseDayweaveMemory(note().replace('version: 1', 'version: 2'))).toEqual({ kind: 'skipped', reason: 'unsupported-version' })
    expect(parseDayweaveMemory(note().replace('expires: 2026-12-04', 'expires: 2026-02-30'))).toEqual({ kind: 'skipped', reason: 'invalid-time' })
  })

  it('respects both the source marker and the independent ledger without exposing old text', () => {
    const later = '2026-12-05T12:00:00Z'
    const forgottenAt = parseDayweaveForgottenLedger(JSON.stringify({ version: 1, ids: { pm_example_1: { forgottenAt: later } } }))
    const fromLedger = parseDayweaveMemory(note(), { forgottenAt })
    const fromFile = parseDayweaveMemory(note().replace('status: active', 'status: forgotten'))
    for (const result of [fromLedger, fromFile]) {
      expect(result).toMatchObject({ kind: 'record', record: { content: '[forgotten]', forgotten: true, sourceState: 'forgotten' } })
      expect(result).not.toHaveProperty('record.topic')
    }
    expect(fromLedger).toHaveProperty('record.updatedAt', Date.parse(later))
    expect(() => parseDayweaveForgottenLedger('{"version":2,"ids":{}}')).toThrow()
  })

  it('selects only known legacy folders, excludes quotes, retains source status and origin tags', () => {
    const path = '\u957f\u671f\u4e8b\u5b9e/test.md'
    const result = parseLegacyObsidianMemory(legacy('dayweave_id: pm_example_1\noperation_id: dry-run'), path)
    expect(result).toMatchObject({
      kind: 'record', record: { source: 'legacy-obsidian', sourceId: 'cm_sample', kind: 'semantic', scope: 'owner',
        content: 'Synthetic legacy body.', importance: 0.8, linkedDayweaveId: 'pm_example_1', sourceOperationId: 'dry-run' },
    })
    expect(parseLegacyObsidianMemory(legacy(), 'unapproved/test.md')).toEqual({ kind: 'skipped', reason: 'unsupported-kind' })
    expect(parseLegacyObsidianMemory(legacy().replace('status: active', 'status: archived'), path))
      .toMatchObject({ kind: 'record', record: { forgotten: true, sourceState: 'archived', content: '[forgotten]' } })
    expect(parseLegacyObsidianMemory(legacy('expires_at: "2026-12-04T00:00:00Z"'), path)).toHaveProperty('record.expiresAt', Date.parse('2026-12-04T00:00:00Z'))
  })

  it('returns aggregate skips plus tombstones for notes missing from the source tree; never rewrites input', async () => {
    const home = await mkdtemp(join(tmpdir(), 'hoshiori-synthetic-memory-'))
    try {
      const ledger = join(home, 'ledger.json')
      const raw = note()
      await writeFile(join(home, 'synthetic.md'), raw)
      await writeFile(join(home, 'ignored.md'), '# not a memory')
      await writeFile(ledger, JSON.stringify({ version: 1, ids: { pm_gone_example: { forgottenAt: instant } } }))
      const scanned = await readMemoryMigrationSource('dayweave', home, { dayweaveForgottenFile: ledger })
      expect(scanned.forgottenLedger).toBe('verified')
      expect(scanned.skipped).toBe(1)
      expect(scanned.skippedByReason).toEqual({ 'unrecognized-format': 1 })
      expect(scanned.records).toMatchObject([
        { sourceId: 'pm_example_1', sourceRef: 'synthetic.md', forgotten: false },
        { sourceId: 'pm_gone_example', forgotten: true, content: '[forgotten]' },
      ])
      expect(await readMemoryMigrationSource('dayweave', home)).toMatchObject({ forgottenLedger: 'not-checked' })
    } finally {
      await rm(home, { force: true, recursive: true })
    }
  })
})

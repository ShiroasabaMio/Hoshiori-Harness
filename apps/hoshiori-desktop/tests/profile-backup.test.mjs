import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { profileBackup } from '../scripts/profile-backup.mjs'

test('restores encrypted product data into a new home without changing the original', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hoshiori-backup-'))
  try {
    const home = join(root, 'original')
    const restored = join(root, 'restored')
    const archive = join(root, 'profile.hoshiori-backup')
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    await mkdir(join(home, 'storages'), { recursive: true })
    await writeFile(join(home, 'profiles', 'web', 'package.json'), '{}')
    await writeFile(join(home, 'storages', 'xingyao_identity.json'), '{"fixture":"星瑶"}')
    await writeFile(join(home, '.credentials.yaml'), 'fixture')
    const password = 'test-only fixture'
    assert.equal(await profileBackup('backup', home, archive, password), 2)
    await assert.rejects(profileBackup('restore', restored, archive, 'wrong'), /passphrase/)
    assert.equal(await profileBackup('restore', restored, archive, password), 2)
    assert.equal(await readFile(join(restored, 'storages', 'xingyao_identity.json'), 'utf8'), '{"fixture":"星瑶"}')
    await assert.rejects(readFile(join(restored, '.credentials.yaml')), { code: 'ENOENT' })
    await assert.rejects(profileBackup('restore', home, archive, password), /new destination/)
    assert.equal(await readFile(join(home, '.credentials.yaml'), 'utf8'), 'fixture')
    const portable = join(root, 'portable.hoshiori-backup')
    const withSettings = join(root, 'restored-with-settings')
    assert.equal(await profileBackup('backup', home, portable, password, true), 3)
    assert.equal(await profileBackup('restore', withSettings, portable, password), 3)
    assert.equal(await readFile(join(withSettings, '.credentials.yaml'), 'utf8'), 'fixture')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

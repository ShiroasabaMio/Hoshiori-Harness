/** Offline encrypted backup and isolated restoration of Hoshiori product data. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAGIC = Buffer.from('HOSHBACK1')
const MAX_BYTES = 160 * 1024 * 1024
const MAX_FILES = 20_000
const DOMAINS = [
  'xingyao_identity', 'xingyao_relations', 'xingyao_persona_presets',
  'xingyao_session_routes', 'xingyao_module_layout', 'xingyao_memory', 'xingyao_memory_settings',
]
const STORAGE_FILES = [
  'xingyao_memory_rag_config.json',
  '.xingyao_memory_rag_secret.json',
  'xingyao_memory_vectors.json',
]
const STORAGE_DIRS = ['hoshiori-video', 'hoshiori-web-search', 'onebot-bridge', 'memes', 'sessions']
const HOME_FILES = ['xingyao-telemetry.json']
const PROFILE_FILES = ['package.json', 'cordis.patch.yml', 'hoshiori-qq-reminders.json']

function included(path) {
  const parts = path.split('/')
  const [root, name, child] = parts
  if (root === '.credentials.yaml' && name === undefined) return true
  if (HOME_FILES.includes(root) && name === undefined) return true
  if (root === 'profiles' && name === 'web') return PROFILE_FILES.includes(child) && parts.length === 3
  if (root === 'storages' && name !== undefined) {
    if (DOMAINS.some(item => [item, item + '.json', item + '.committed.json'].includes(name))) return true
    if (STORAGE_FILES.includes(name) && parts.length === 2) return true
    if (STORAGE_DIRS.includes(name)) return true
    if (name.startsWith('im_')) return true
  }
  return false
}

async function statIfPresent(path) {
  try { return await lstat(path) } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
}

function assertPlain(path, info) {
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw new Error(`Unsupported backup entry: ${path}`)
}

async function readProfile(home, withCredentials) {
  const profile = join(home, 'profiles', 'web')
  for (const directory of [home, join(home, 'profiles'), profile]) {
    const info = await statIfPresent(directory)
    if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error('Use an existing Hoshiori data directory.')
  }
  const storage = join(home, 'storages')
  const storageInfo = await statIfPresent(storage)
  if (storageInfo) assertPlain('storages', storageInfo)
  const roots = [
    ...PROFILE_FILES.map(name => join(profile, name)),
    ...HOME_FILES.map(name => join(home, name)),
  ]
  if (storageInfo?.isDirectory()) {
    roots.push(...(await readdir(storage)).filter(name => included('storages/' + name)).map(name => join(storage, name)))
  }
  if (withCredentials) roots.push(join(home, '.credentials.yaml'))
  const entries = []
  let total = 0
  async function collect(absolute) {
    const path = relative(home, absolute).split(sep).join('/')
    const info = await statIfPresent(absolute)
    if (!info) return
    assertPlain(path, info)
    if (info.isDirectory()) {
      for (const name of (await readdir(absolute)).sort()) await collect(join(absolute, name))
      return
    }
    total += info.size
    if (entries.length >= MAX_FILES || total > MAX_BYTES) throw new Error('Selected data exceeds the supported backup size.')
    entries.push({ path, data: (await readFile(absolute)).toString('base64') })
  }
  for (const root of roots) await collect(root)
  if (!entries.some(entry => entry.path === 'profiles/web/package.json')) throw new Error('The web profile has no manifest.')
  return entries
}

function encrypt(entries, password) {
  const salt = randomBytes(16)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), nonce)
  cipher.setAAD(MAGIC)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entries)), cipher.final()])
  return Buffer.concat([MAGIC, salt, nonce, cipher.getAuthTag(), ciphertext])
}

function decrypt(bytes, password) {
  if (bytes.length < 54 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Unknown Hoshiori backup format.')
  const start = MAGIC.length
  const salt = bytes.subarray(start, start + 16)
  const nonce = bytes.subarray(start + 16, start + 28)
  const cipher = createDecipheriv('aes-256-gcm', scryptSync(password, salt, 32), nonce)
  cipher.setAAD(MAGIC)
  cipher.setAuthTag(bytes.subarray(start + 28, start + 44))
  let entries
  try {
    entries = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(start + 44)), cipher.final()]).toString('utf8'))
  } catch {
    throw new Error('The backup could not be opened with that passphrase.')
  }
  if (!Array.isArray(entries) || entries.length > MAX_FILES) throw new Error('Invalid Hoshiori backup contents.')
  const seen = new Set()
  let total = 0
  for (const row of entries) {
    if (typeof row?.path !== 'string' || typeof row?.data !== 'string'
      || !row.path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[\\:\u0000]/u.test(part))
      || !included(row.path) || seen.has(row.path.toLowerCase())) throw new Error('Invalid Hoshiori backup entry.')
    seen.add(row.path.toLowerCase())
    total += Buffer.byteLength(row.data, 'base64')
    if (total > MAX_BYTES) throw new Error('Backup data exceeds the supported size.')
  }
  if (!seen.has('profiles/web/package.json')) throw new Error('The backup has no web profile.')
  return entries
}

/**
 * Export from a stopped Core profile or restore into a new data directory.
 * @param mode - Backup or restore.
 * @param homePath - Source home during backup, or absent destination during restore.
 * @param archivePath - Encrypted backup file.
 * @param password - Passphrase kept in memory for this operation.
 * @param withCredentials - Include the credential file during backup.
 * @returns Number of backed up or restored files.
 */
export async function profileBackup(mode, homePath, archivePath, password, withCredentials = false) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('A backup passphrase is required.')
  const home = resolve(homePath)
  const archive = resolve(archivePath)
  if (mode === 'backup') {
    const entries = await readProfile(home, withCredentials)
    await writeFile(archive, encrypt(entries, password), { flag: 'wx', mode: 0o600 })
    return entries.length
  }
  if (mode !== 'restore') throw new Error('Choose backup or restore.')
  if (await statIfPresent(home)) throw new Error('Choose a new destination directory for restore.')
  const info = await lstat(archive)
  if (!info.isFile() || info.size > MAX_BYTES * 1.5) throw new Error('The archive is not a supported backup file.')
  const entries = decrypt(await readFile(archive), password)
  const parent = dirname(home)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(parent, '.hoshiori-restore-'))
  try {
    for (const row of entries) {
      const path = join(staging, ...row.path.split('/'))
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, Buffer.from(row.data, 'base64'), { flag: 'wx', mode: 0o600 })
    }
    if (await statIfPresent(home)) throw new Error('The restore destination was created by another process.')
    await rename(staging, home)
  } finally {
    if (await statIfPresent(staging)) await rm(staging, { recursive: true, force: true })
  }
  return entries.length
}

/**
 * Run offline maintenance from the packaged Core or a source checkout.
 * @param args - Verb, data home, archive and optional credential flag.
 */
export async function runProfileBackup(args) {
  try {
    const [mode, home, archive, option] = args
    if (!mode || !home || !archive || (option !== undefined && (option !== '--with-credentials' || mode !== 'backup'))) {
      throw new Error('Usage: node profile-backup.mjs backup|restore HOME ARCHIVE [--with-credentials]')
    }
    const password = process.env.HOSHIORI_BACKUP_PASSPHRASE
    Reflect.deleteProperty(process.env, 'HOSHIORI_BACKUP_PASSPHRASE')
    const count = await profileBackup(mode, home, archive, password, option === '--with-credentials')
    process.stdout.write(`${mode}: ${count} files\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await runProfileBackup(process.argv.slice(2))
}

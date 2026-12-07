/** Cached disk usage of the files owned by Hoshiori's built-in features. */
import { lstat, readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'

const packages = {
  memory: 'experimental-xingyao-memory',
  rag: 'experimental-xingyao-memory',
  qq: 'hoshiori-onebot',
  bridge: 'hoshiori-onebot-bridge',
  memes: 'hoshiori-memes',
  search: 'hoshiori-web-search',
} as const

type ModuleId = keyof typeof packages
type Usage = { bytes: number; complete: boolean }
type Profile = { home: string; dir: string; installAnchor: string }
const IDS = Object.keys(packages) as ModuleId[]
const MAX_ENTRIES = 12_000

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function measure(roots: readonly string[]): Promise<Usage> {
  const todo = [...new Set(roots)]
  let bytes = 0
  let complete = true
  for (let count = 0; todo.length > 0 && count < MAX_ENTRIES; count++) {
    const path = todo.pop()
    if (path === undefined) break
    try {
      const stat = await lstat(path)
      if (stat.isFile()) bytes += stat.size
      if (stat.isDirectory()) {
        const entries = await readdir(path, { withFileTypes: true })
        todo.push(...entries.filter(entry => !entry.isSymbolicLink() && entry.name !== 'node_modules')
          .map(entry => join(path, entry.name)))
      }
    } catch (error) {
      if (!missing(error)) complete = false
    }
  }
  return { bytes, complete: complete && todo.length === 0 }
}

function localPath(value: unknown): value is string {
  return typeof value === 'string' && isAbsolute(value)
    && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(value))
}

async function bridgeFiles(root: string): Promise<string[]> {
  const files = [root]
  try {
    const saved: unknown = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
    if (saved === null || typeof saved !== 'object') return files
    const cwd = 'workingDir' in saved ? saved.workingDir : undefined
    const exe = 'executable' in saved ? saved.executable : undefined
    if (localPath(cwd) && dirname(cwd) !== cwd && cwd !== root) files.push(cwd)
    if (localPath(exe) && (!localPath(cwd) || dirname(exe) !== cwd)) files.push(exe)
  } catch (error) {
    if (!missing(error)) throw error
  }
  return files
}

/** Create one profile-scoped collector that shares concurrent reads for 30 seconds.
 * @param profile - Paths of the running Hoshiori profile.
 * @returns A reader for the per-module logical byte counts.
 */
export function createModuleUsage(profile: Profile) {
  const installed = createRequire(profile.installAnchor)
  let resolve = installed.resolve
  try {
    resolve = createRequire(installed.resolve('@deepseek-ai/dsh-hoshiori-app/package.json')).resolve
  } catch (_unbundled) {
    // Profiles can mount these plugins directly as well.
  }
  const root = join(profile.home, 'storages')
  const storageFiles = (...names: string[]): string[] =>
    names.flatMap(name => [name, name + '.json', name + '.committed.json'].map(file => join(root, file)))
  let cached: { until: number; values: Promise<Record<ModuleId, Usage>> } | undefined
  return () => {
    if (cached !== undefined && cached.until > Date.now()) return cached.values
    const values = Promise.all(IDS.map(async (id): Promise<readonly [ModuleId, Usage]> => {
      const paths: string[] = []
      let packageMeasured = true
      try {
        const manifest = resolve(`@deepseek-ai/dsh-${packages[id]}/package.json`)
        paths.push(manifest, join(dirname(manifest), 'lib'))
      } catch {
        packageMeasured = false
      }
      switch (id) {
        case 'memory':
          paths.push(...storageFiles('xingyao_memory', 'xingyao_memory_settings'))
          break
        case 'rag': paths.push(join(profile.dir, 'xingyao-rag')); break
        case 'qq': paths.push(...storageFiles('im_messages', 'im_sessions', 'im_receipts')); break
        case 'memes': paths.push(join(profile.home, 'memes')); break
        case 'search': paths.push(join(profile.dir, 'hoshiori-web-search')); break
        case 'bridge':
          try {
            paths.push(...await bridgeFiles(join(profile.home, 'onebot-bridge')))
          } catch {
            paths.push(join(profile.home, 'onebot-bridge'))
            packageMeasured = false
          }
          break
      }
      const usage = await measure(paths)
      return [id, { bytes: usage.bytes, complete: usage.complete && packageMeasured }]
    })).then(entries => Object.fromEntries(entries) as Record<ModuleId, Usage>)
    cached = { until: Date.now() + 30_000, values }
    return values
  }
}

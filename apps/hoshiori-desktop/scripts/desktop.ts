/** Build and launch the Windows desktop product from the repository. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { deduplicateStagedWorkspacePackages, materializeStagedLinks } from '../../../scripts/build-exe-for-python-sdk-staging.ts'
import primaryLock from '../../../scripts/primary-runtime/lock.json' with { type: 'json' }
import { verifyRuntimeClosure } from '../../../scripts/verify-runtime-closure.ts'

const app = resolve(import.meta.dirname, '..')
const root = resolve(app, '../..')
const native = join(app, 'src-tauri')
const artifacts = join(root, '.artifacts')
const require = createRequire(import.meta.url)

function run(file: string, args: string[], cwd: string, env = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${file} exited with ${code ?? signal}`))
    })
  })
}

const PRUNE_DIR_NAMES = new Set([
  '__tests__',
  'test',
  'tests',
  'docs',
  'example',
  'examples',
  '.github',
  'coverage',
])

const PRUNE_FILE_SUFFIXES = [
  '.d.ts',
  '.d.mts',
  '.d.cts',
  '.d.ts.map',
  '.js.map',
  '.mjs.map',
  '.cjs.map',
  '.css.map',
  '.tsbuildinfo',
]

const PRUNE_EXACT_FILES = new Set([
  '.npmignore',
  '.gitignore',
  '.editorconfig',
  '.eslintrc',
  '.eslintrc.js',
  '.eslintrc.json',
  '.prettierrc',
  '.prettierrc.json',
  'tsconfig.json',
  'tsconfig.tsbuildinfo',
])

const NON_WIN_X64_PREBUILD = /^(?:darwin|linux|android|freebsd|openbsd|sunos|win32-(?:ia32|arm64))(?:-|$)/iu

function shouldPruneFile(name: string): boolean {
  const lower = name.toLowerCase()
  if (PRUNE_EXACT_FILES.has(lower)) return true
  if (PRUNE_FILE_SUFFIXES.some(suffix => lower.endsWith(suffix))) return true
  if (/^(?:readme|changelog|history|contributing)(?:\.[a-z0-9]+)?$/iu.test(name)) return true
  return false
}

async function dirStats(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const sub = await dirStats(full)
      files += sub.files
      bytes += sub.bytes
    } else {
      const stat = await lstat(full)
      files += 1
      bytes += stat.size
    }
  }
  return { files, bytes }
}

async function pruneNodeModules(dir: string, parentName = ''): Promise<{ removedFiles: number; removedBytes: number }> {
  let removedFiles = 0
  let removedBytes = 0
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const lower = entry.name.toLowerCase()
      const isNonWinPrebuild = (parentName === 'prebuilds' || parentName === 'prebuild') && NON_WIN_X64_PREBUILD.test(entry.name)
      if (PRUNE_DIR_NAMES.has(lower) || isNonWinPrebuild) {
        const stats = await dirStats(full)
        await rm(full, { recursive: true, force: true })
        removedFiles += stats.files
        removedBytes += stats.bytes
        continue
      }
      const sub = await pruneNodeModules(full, lower)
      removedFiles += sub.removedFiles
      removedBytes += sub.removedBytes
    } else if (shouldPruneFile(entry.name)) {
      const stat = await lstat(full)
      await rm(full, { force: true })
      removedFiles += 1
      removedBytes += stat.size
    }
  }
  return { removedFiles, removedBytes }
}

async function prunePayload(payload: string): Promise<void> {
  const nodeModules = join(payload, 'node_modules')
  try {
    await access(nodeModules)
  } catch {
    return
  }
  const { removedFiles, removedBytes } = await pruneNodeModules(nodeModules)
  const remaining = await dirStats(payload)
  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MiB`
  console.log(
    `[hoshiori-bundle] Pruned ${removedFiles} non-runtime files (${mb(removedBytes)}); remaining payload: ${remaining.files} files (${mb(remaining.bytes)}).`,
  )
}

const PKG_ASSET_GLOBS = [
  'package.json',
  '*.mjs',
  'scripts/profile-backup.mjs',
  '*.yml',
  'node_modules/**/*.js',
  'node_modules/**/*.cjs',
  'node_modules/**/*.mjs',
  'node_modules/**/package.json',
  'node_modules/**/*.json',
  'node_modules/@deepseek-ai/dsh-*/**/*.{svg,png,jpg,jpeg,webp}',
  'node_modules/**/*.md',
  'node_modules/**/*.dll',
  'node_modules/**/*.node',
  'node_modules/**/*.wasm',
  'node_modules/**/*.yaml',
  'node_modules/**/*.yml',
  'node_modules/@deepseek-ai/dsh-web-frontend/dist/**/*',
  'node_modules/@deepseek-ai/dsh-sandbox-windows-acl/assets/**/*',
]

async function injectPkgConfig(payload: string): Promise<void> {
  const manifestPath = join(payload, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
  const sourceModules = join(root, 'node_modules').replaceAll('\\', '/')
  const pkgPatch = {
    bin: 'core.mjs',
    pkg: {
      assets: PKG_ASSET_GLOBS,
      ignore: [
        '**/node_modules/@deepseek-ai/dsh/src/**',
        '**/node_modules/@deepseek-ai/dsh-*/src/**',
        '**/node_modules/@deepseek-ai/dsh/docs/**',
        `${sourceModules}/**`,
        `${sourceModules}/.pnpm/**`,
        ...['packages', 'apps', 'vendor', 'native', 'scripts'].map(dir => `${join(root, dir).replaceAll('\\', '/')}/**`),
        `${root.replaceAll('\\', '/')}/tsconfig*.json`,
        '**/*.map',
        '**/*.d.ts',
        '**/*.d.mts',
        '**/*.d.cts',
      ],
    },
  }
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, ...pkgPatch }, null, 2)}\n`, 'utf8')
}

async function resolveNsisEnv(baseEnv: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  if (baseEnv.NSIS_PATH) return baseEnv
  const candidates = [
    process.env['ProgramFiles(x86)'] ? join(process.env['ProgramFiles(x86)'], 'NSIS') : undefined,
    process.env.ProgramFiles ? join(process.env.ProgramFiles, 'NSIS') : undefined,
  ].filter((value): value is string => value !== undefined)
  for (const dir of candidates) {
    try {
      await access(join(dir, 'makensis.exe'))
      return { ...baseEnv, NSIS_PATH: dir }
    } catch {
      // Try next candidate.
    }
  }
  return baseEnv
}

const pnpm = process.env.npm_execpath
if (process.platform !== 'win32' || process.arch !== 'x64' || pnpm === undefined) {
  throw new Error('Run the Hoshiori desktop scripts through pnpm on Windows x64.')
}
const mode = process.argv[2]
if (mode !== 'build' && mode !== 'bundle' && mode !== 'dev' && mode !== 'start') {
  throw new Error('Expected build, bundle, dev or start.')
}
if (mode === 'dev' || mode === 'build') await run(process.execPath, [pnpm, 'run', 'build:artifacts', '--serial'], root)
if (mode === 'dev' || mode === 'start') {
  await run('cargo', ['run', '--locked', ...process.argv.slice(3)], native, { ...process.env, HOSHIORI_DEV_NODE: process.execPath })
} else {
  const closure = await verifyRuntimeClosure(root, 'apps/hoshiori-desktop/package.json', false)
  if (closure.failures.length > 0) {
    throw new Error(`Hoshiori Core deployment is missing workspace dependencies:\n${closure.failures.join('\n')}`)
  }
  await mkdir(artifacts, { recursive: true })
  // Resolve runtime dependencies without falling back to workspace node_modules.
  const directory = await mkdtemp(join(tmpdir(), 'hoshiori-release-'))
  try {
    const payload = join(directory, 'payload')
    const runtimeOut = join(directory, 'runtime')
    await mkdir(runtimeOut, { recursive: true })
    await run(process.execPath, [pnpm, '--filter', '@deepseek-ai/hoshiori-desktop', 'deploy', '--prod',
      '--config.allow-unused-patches=true', '--config.node-linker=hoisted',
      `--config.pnpmfile=${join(root, 'scripts/python-runtime-deploy.pnpmfile.mjs')}`,
      '--config.link-workspace-packages=true', '--config.hoist-workspace-packages=false', payload], root)
    await materializeStagedLinks(payload)
    await deduplicateStagedWorkspacePackages(payload, payload)
    await prunePayload(payload)
    await injectPkgConfig(payload)

    const coreExe = join(runtimeOut, 'hoshiori-core.exe')
    const pkgCache = join(artifacts, 'hoshiori-pkg-cache')
    await mkdir(pkgCache, { recursive: true })
    await run(process.execPath, [
      pnpm, 'exec', 'pkg', payload,
      '--sea', '--compress', 'Zstd',
      '--targets', `node${primaryLock.nodeVersion}-win-x64`,
      '--output', coreExe,
    ], root, { ...process.env, PKG_CACHE_PATH: pkgCache })

    const rgSource = join(payload, 'node_modules', '@vscode', 'ripgrep-win32-x64', 'bin', 'rg.exe')
    if (existsSync(rgSource)) {
      await copyFile(rgSource, join(runtimeOut, 'hoshiori-core-rg.exe'))
    }

    const runtimeStats = await dirStats(runtimeOut)
    console.log(
      `[hoshiori-bundle] Single-file SEA runtime ready: ${runtimeStats.files} files (${(runtimeStats.bytes / (1024 * 1024)).toFixed(1)} MiB).`,
    )

    await run(process.execPath, ['--test', join(app, 'tests', 'core.test.mjs')], directory,
      { ...process.env, HOSHIORI_CORE_EXE: coreExe })

    const config = join(directory, 'bundle.json')
    await writeFile(config, JSON.stringify({ bundle: { resources: { [runtimeOut]: 'runtime/' } } }), 'utf8')
    const tauriEnv = await resolveNsisEnv(process.env)
    await run(process.execPath, [require.resolve('@tauri-apps/cli/tauri.js'), 'build', '--config', config, ...process.argv.slice(3)], app, tauriEnv)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

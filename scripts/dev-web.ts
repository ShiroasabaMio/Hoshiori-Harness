/**
 * The Web development loop: build once, serve through `dsh web`, and keep every
 * browser-side artifact rebuilt on source edits, in one terminal.
 *
 * Stages, in order: `pnpm run build:artifacts` (skipped by `--skip-build`), three
 * long-lived watchers, then `dsh web` (skipped by `--no-serve`). The watchers
 * exist because the compile shell links built lib products rather than
 * sources: `tsc -b tsconfig.client.json --watch` emits `lib/types` (the tsdown
 * lib entries are that emit, not `src`), tsdown watch bundles `lib/index.js`
 * and `lib/client.js`, and `vite build --watch` rewrites `apps/web/dist`, which
 * `dsh web` serves. A missing watcher does not fail — it silently shows the
 * previous artifact, so an edit appears to do nothing; any stage exiting on its
 * own therefore stops the loop with exit code 1.
 *
 * Reload signaling is not this script's business — the host webserver
 * stat-polls the bundles it serves and broadcasts `rebuilt` frames itself, so
 * any process that rewrites `lib/client.js` files triggers reloads.
 *
 * MUST NOT run beside `pnpm run build` or `build:artifacts`: they write the same `lib/` and
 * `apps/web/dist/` trees. The build stage here finishes before any watcher starts.
 *
 * Usage: `pnpm run dev:web [--skip-build] [--no-serve] [--poll[=ms]] [--watch-mode <ondemand|resident>]`
 *   `[--scope <pkg>[,<pkg>...]]... [--with-shell|--no-shell] [--isolate <entry-id>[:mode]]... [dsh web arguments]`.
 * Each `--scope` narrows tsdown and `tsc -b --watch` to the named client packages (directory path, short folder name,
 * package name, or `changed` for packages with local git changes). When scoped to dynamic plugins only, the Vite shell
 * watcher is skipped unless `--with-shell` is passed; `--no-shell` skips Vite in any mode.
 * Native watching defaults to `--watch-mode=ondemand` (lightweight `fs.watch` spawning short-lived per-package tsdown
 * builds so Rolldown memory returns to the OS immediately); `--poll` defaults to `resident`.
 * Each `--isolate` sets `__unstable_enable_client_isolation` on one Loader entry (`script` by default,
 * `style`, or `scriptandstyle`). Its temporary overlay is the last `--patch` passed to `dsh web`,
 * so it wins over the profile and every forwarded overlay.
 * An entry id absent from the composed profile only produces the Loader's `patch: entry "<id>" not found`
 * warning naming that overlay; the server still starts with the entry unisolated.
 * `--skip-build` requires the artifact tree from a prior `build` or `build:artifacts`: every
 * watcher is incremental over the previous stage's output and none of them
 * bootstraps a missing tree. `--no-serve` keeps only the watchers, for a
 * `dsh web` started elsewhere. `--poll` switches the source watchers to polling
 * (default 500ms): network mounts (weka) deliver no inotify events, so native
 * watching sees the initial build only and never a source change. Polling has
 * to reach tsc too — a native-watching tsc never re-emits `lib/types`, which
 * strands the other two stages on stale input.
 *
 * Shutdown: Ctrl+C reaches every stage through the terminal's process group, so
 * the script only waits for them and escalates survivors; SIGTERM is addressed
 * to this process alone and is forwarded once. The exit code is 130 after
 * SIGINT, 0 after SIGTERM, and 1 when a stage exited on its own.
 *
 * Each package keeps its own tsdown.config.ts untouched: this script layers
 * `watch` through API-level inline config (tsdown workspace mode fills inline
 * keys under each package's file config, and no package config defines it).
 */
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ClientIsolation } from '@deepseek-ai/dsh-client-modules'
import { execa, execaSync } from 'execa'
import type { TsdownBundle } from 'tsdown'
import {
  CLIENT_BUILD_PROFILE_SELECTOR,
  clientBuildProcessEnvironment,
  repositoryClientBuildEnvironment,
} from './client-build-environment.ts'
import { pnpmInvocation } from './pnpm-invocation.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

/** Client-face type emit feeding every tsdown lib entry in the watch set. */
const CLIENT_TYPE_PROGRAM = 'tsconfig.client.json'

/** Compile-shell workspace whose dist `dsh web` serves. */
const SHELL_PACKAGE = '@deepseek-ai/dsh-web-frontend'

/** Workspace directory containing the compile-shell package. */
const SHELL_DIR = 'apps/web'

/** Client shell library package whose changes require rebuilding `apps/web/dist`. */
const CLIENT_WEB_PACKAGE_DIR = 'packages/client/web'

/**
 * Test infrastructure builds through the client preset but never enters the
 * shell's module graph, so it is not a dev-loop artifact.
 */
const TEST_INFRASTRUCTURE_PREFIX = 'packages/test-support/'

/** Controls whether `vite build --watch` runs alongside the client watchers. */
export type DevWebShellMode = 'auto' | 'always' | 'never'

/** Controls how client packages are watched: short-lived per-package builds or resident Rolldown watchers. */
export type DevWebWatchMode = 'ondemand' | 'resident'

/**
 * Sample one local public environment for every long-lived watcher stage.
 * @param root - repository root supplying version and Git metadata.
 * @param environment - watcher launch environment supplying public extensions.
 * @returns process environment shared by tsdown and spawned watcher stages.
 */
export function devWebBuildEnvironment(
  root: string,
  environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return clientBuildProcessEnvironment(environment, repositoryClientBuildEnvironment(root, environment))
}

/** Resolved `dev-web` command line: the script's own flags plus the arguments forwarded to `dsh web`. */
export interface DevWebArguments {
  /** Skip the `pnpm run build:artifacts` that otherwise precedes the watchers. */
  readonly skipBuild: boolean
  /** Start `dsh web`; false keeps only the rebuild watchers beside an already running server. */
  readonly serve: boolean
  /** Source-watcher polling interval in milliseconds; undefined selects native watching. */
  readonly pollInterval: number | undefined
  /** Arguments forwarded verbatim to `dsh web`, in order. */
  readonly appArgs: readonly string[]
  /** Loader entries forced into Client isolation, in command-line order; each entry id appears once. */
  readonly isolate: readonly DevWebIsolation[]
  /** Optional package selectors narrowing tsdown and tsc watch; empty watches every client package. */
  readonly scopes: readonly string[]
  /** Whether to run `vite build --watch`: auto skips it when scoped only to dynamic plugins. */
  readonly shell: DevWebShellMode
  /** Client watcher strategy: `ondemand` by default for native watching, `resident` for `--poll`. */
  readonly watchMode: DevWebWatchMode
}

/** One `--isolate` request. */
export interface DevWebIsolation {
  /** Loader entry id in the composed `web` profile, such as `ui-schedule`. */
  readonly entryId: string
  /** Isolation written to the entry. */
  readonly mode: ClientIsolation
}

/** Polling interval selected by a bare `--poll`. */
const DEFAULT_POLL_INTERVAL = 500

/**
 * Parse one `--isolate` value.
 * @param value - `<entry-id>` or `<entry-id>:<mode>`.
 * @returns the request; the mode defaults to `script`.
 * @throws Error when the entry id is empty or the mode is not an isolation value.
 */
function parseIsolation(value: string): DevWebIsolation {
  const separator = value.indexOf(':')
  const entryId = separator === -1 ? value : value.slice(0, separator)
  const mode = separator === -1 ? 'script' : value.slice(separator + 1)
  if (entryId === '' || entryId.startsWith('--')) throw new Error(`dev-web: --isolate needs a Loader entry id, received "${value}"`)
  if (mode !== 'script' && mode !== 'style' && mode !== 'scriptandstyle') {
    throw new Error(`dev-web: --isolate mode must be script, style, or scriptandstyle, received "${mode}" in "${value}"`)
  }
  return { entryId, mode }
}

/**
 * Render the overlay that applies the requested isolation to existing Loader entries.
 * @param isolate - parsed `--isolate` requests.
 * @returns a `dsh --patch` overlay document with one entry patch per request.
 */
export function renderIsolationOverlay(isolate: readonly DevWebIsolation[]): string {
  const lines = ['# Generated by scripts/dev-web.ts --isolate; removed when dev-web exits.']
  for (const { entryId, mode } of isolate) {
    lines.push(`- id: ${JSON.stringify(entryId)}`, `  __unstable_enable_client_isolation: ${mode}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * Parse one `--scope` token, accepting comma-separated package selectors.
 * @param value - comma-separated list of package selectors or `changed`.
 * @returns normalized non-empty selector tokens.
 * @throws Error when the value is empty, starts with `--`, or contains an empty entry.
 */
function parseScopeSelectors(value: string): string[] {
  if (value === '' || value.startsWith('--')) {
    throw new Error(`dev-web: --scope needs a package selector, received "${value}"`)
  }
  const selectors = value.split(',').map(part => part.trim())
  if (selectors.some(part => part === '' || part.startsWith('--'))) {
    throw new Error(`dev-web: --scope needs a package selector, received "${value}"`)
  }
  return selectors
}

/**
 * Parse the script's command line. `--skip-build`, `--no-serve`, `--poll[=ms]`,
 * `--scope <pkg>[,<pkg>...]` (repeatable, also accepts `=`), `--with-shell`, `--no-shell`, and
 * `--isolate <entry-id>[:mode]` (repeatable, also accepts `=`) belong to this script; a bare `--` is
 * dropped; every other token is forwarded to `dsh web`.
 * @param argv - arguments after the script path.
 * @returns the resolved flags and forwarded arguments.
 * @throws Error when `--poll` carries a non-positive or non-integer interval, when
 * `--scope` is malformed, when `--with-shell` and `--no-shell` are both passed, when
 * `--isolate` is malformed or repeats an entry id, or when `--no-serve` leaves
 * forwarded arguments or isolation requests without a `dsh web` process.
 */
export function parseDevWebArguments(argv: readonly string[]): DevWebArguments {
  let skipBuild = false
  let serve = true
  let pollInterval: number | undefined
  let shell: DevWebShellMode = 'auto'
  let requestedWatchMode: DevWebWatchMode | undefined
  const appArgs: string[] = []
  const isolate: DevWebIsolation[] = []
  const scopes: string[] = []
  const seenScopes = new Set<string>()
  const args = argv[Symbol.iterator]()
  for (const arg of args) {
    // `pnpm run` forwards a `--` separator verbatim; it carries no meaning here.
    if (arg === '--') continue
    if (arg === '--skip-build') skipBuild = true
    else if (arg === '--no-serve') serve = false
    else if (arg === '--with-shell') {
      if (shell === 'never') throw new Error('dev-web: --with-shell and --no-shell cannot be combined')
      shell = 'always'
    } else if (arg === '--no-shell') {
      if (shell === 'always') throw new Error('dev-web: --with-shell and --no-shell cannot be combined')
      shell = 'never'
    } else if (arg === '--poll' || arg.startsWith('--poll=')) {
      pollInterval = arg === '--poll' ? DEFAULT_POLL_INTERVAL : Number(arg.slice('--poll='.length))
      if (!Number.isInteger(pollInterval) || pollInterval <= 0) throw new Error(`dev-web: invalid --poll interval "${arg}"`)
    } else if (arg === '--watch-mode' || arg.startsWith('--watch-mode=')) {
      const mode = arg === '--watch-mode' ? args.next().value ?? '' : arg.slice('--watch-mode='.length)
      if (mode !== 'ondemand' && mode !== 'resident') {
        throw new Error(`dev-web: --watch-mode must be ondemand or resident, received "${mode}"`)
      }
      requestedWatchMode = mode
    } else if (arg === '--scope' || arg.startsWith('--scope=')) {
      const raw = arg === '--scope' ? args.next().value ?? '' : arg.slice('--scope='.length)
      for (const selector of parseScopeSelectors(raw)) {
        if (seenScopes.has(selector)) continue
        seenScopes.add(selector)
        scopes.push(selector)
      }
    } else if (arg === '--isolate' || arg.startsWith('--isolate=')) {
      const request = parseIsolation(arg === '--isolate' ? args.next().value ?? '' : arg.slice('--isolate='.length))
      if (isolate.some(existing => existing.entryId === request.entryId)) {
        throw new Error(`dev-web: --isolate names entry "${request.entryId}" more than once`)
      }
      isolate.push(request)
    } else appArgs.push(arg)
  }
  if (!serve && appArgs.length > 0) {
    throw new Error(`dev-web: --no-serve leaves no dsh web process for ${appArgs[0] ?? ''}`)
  }
  if (!serve && isolate.length > 0) {
    throw new Error('dev-web: --no-serve leaves no dsh web process for --isolate')
  }
  if (pollInterval !== undefined && requestedWatchMode === 'ondemand') {
    throw new Error('dev-web: --poll requires --watch-mode=resident because polling targets mounts without native fs.watch events')
  }
  const watchMode: DevWebWatchMode = requestedWatchMode ?? (pollInterval !== undefined ? 'resident' : 'ondemand')
  return { skipBuild, serve, pollInterval, appArgs, isolate, scopes, shell, watchMode }
}

/**
 * Discover the watch workspace by declaration: every packages/<group>/<name>
 * whose package.json carries `dsh.client` with platform "web" is a client
 * plugin bundle emitter. Scanned once at startup — a package added while
 * watching means restarting this script.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative plugin package directories.
 */
export function discoverPluginDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const manifestPath of globSync('packages/*/*/package.json', { cwd: root }).sort()) {
    const manifest = JSON.parse(readFileSync(join(root, manifestPath), 'utf8')) as {
      dsh?: { client?: { platform?: unknown } }
    }
    if (manifest.dsh?.client?.platform === 'web') dirs.push(dirname(manifestPath).split(sep).join('/'))
  }
  return dirs
}

/**
 * Discover the statically linked library packages: the other half of the same
 * partition {@link discoverPluginDirs} takes. A package that builds through the
 * client preset without declaring `dsh.client` has no loader-delivered browser
 * half, so the compile shell links its `lib/index.js` instead — and an edit to
 * its source reaches the browser only once that bundle is rewritten. Deriving
 * the set from the build preset rather than a hand list keeps it correct when
 * dependency sections move around; deriving it from `dependencies` would not,
 * because client packages declare their build inputs as devDependencies.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative library package directories.
 */
export function discoverLibraryDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const configPath of globSync('packages/*/*/tsdown.config.ts', { cwd: root }).sort()) {
    const dir = dirname(configPath).split(sep).join('/')
    if (dir.startsWith(TEST_INFRASTRUCTURE_PREFIX)) continue
    if (!readFileSync(join(root, configPath), 'utf8').includes('tsdown.client.ts')) continue
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
      dsh?: { client?: unknown }
    }
    if (manifest.dsh?.client === undefined) dirs.push(dir)
  }
  return dirs
}

/** Resolved watch targets after applying `--scope` and `--with-shell`/`--no-shell`. */
export interface ScopedWatchTargets {
  /** Workspace-relative plugin package directories to watch. */
  readonly pluginDirs: readonly string[]
  /** Workspace-relative static library package directories to watch. */
  readonly libraryDirs: readonly string[]
  /** Whether `vite build --watch` should run for this target set. */
  readonly watchShell: boolean
}

/**
 * Inspect `git status --porcelain` and return every candidate workspace directory
 * containing modified or untracked files.
 * @param root - repository root to inspect.
 * @param candidateDirs - workspace-relative package directories eligible for watching.
 * @returns sorted subset of `candidateDirs` with local git changes.
 * @throws Error when `git status` fails to execute.
 */
export function discoverChangedPackageDirs(
  root: string,
  candidateDirs: readonly string[],
): string[] {
  const result = execaSync('git', ['status', '--porcelain', '-uall'], { cwd: root, reject: false })
  if (result.exitCode !== 0) {
    throw new Error(`dev-web: --scope=changed requires git status (${result.stderr || `exit ${String(result.exitCode)}`})`)
  }
  const changed = new Set<string>()
  for (const line of result.stdout.split(/\r?\n/u)) {
    if (line.length < 4) continue
    let rawPath = line.slice(3).trim()
    const renameArrow = rawPath.indexOf(' -> ')
    if (renameArrow !== -1) rawPath = rawPath.slice(renameArrow + 4)
    if (rawPath.startsWith('"') && rawPath.endsWith('"')) rawPath = rawPath.slice(1, -1)
    const normalized = rawPath.split('\\').join('/')
    for (const dir of candidateDirs) {
      if (normalized === dir || normalized.startsWith(`${dir}/`)) changed.add(dir)
    }
  }
  return candidateDirs.filter(dir => changed.has(dir))
}

/**
 * Narrow discovered plugin and library directories according to `--scope` selectors
 * and determine whether the compile-shell Vite watcher is needed.
 * @param root - repository root containing the package manifests.
 * @param pluginDirs - all discovered client plugin directories.
 * @param libraryDirs - all discovered client-preset library directories.
 * @param scopes - `--scope` selectors; empty keeps every discovered package.
 * @param shell - `--with-shell` / `--no-shell` / `auto` mode.
 * @returns narrowed plugin and library lists plus whether to start Vite watch.
 * @throws Error when a selector matches no known client package or is ambiguous.
 */
export function resolveScopedTargets(
  root: string,
  pluginDirs: readonly string[],
  libraryDirs: readonly string[],
  scopes: readonly string[],
  shell: DevWebShellMode,
): ScopedWatchTargets {
  if (scopes.length === 0) {
    return { pluginDirs, libraryDirs, watchShell: shell !== 'never' }
  }
  const allDirs = [...pluginDirs, ...libraryDirs]
  const pluginSet = new Set(pluginDirs)
  const librarySet = new Set(libraryDirs)
  const manifestNames = new Map<string, string>()
  for (const dir of allDirs) {
    const manifestPath = join(root, dir, 'package.json')
    if (!existsSync(manifestPath)) continue
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: unknown }
    if (typeof manifest.name === 'string') manifestNames.set(dir, manifest.name)
  }

  const selected = new Set<string>()
  for (const selector of scopes) {
    if (selector === 'changed') {
      const changedDirs = discoverChangedPackageDirs(root, allDirs)
      if (changedDirs.length === 0) {
        throw new Error('dev-web: --scope=changed matched no modified client packages; pass explicit --scope <pkg> or use pnpm run start:web')
      }
      for (const dir of changedDirs) selected.add(dir)
      continue
    }
    const normalized = selector.split('\\').join('/').replace(/^\.\/|\/+$/gu, '')
    const matches = allDirs.filter((dir) => {
      if (dir === normalized || basename(dir) === normalized) return true
      const pkgName = manifestNames.get(dir)
      if (pkgName === undefined) return false
      return pkgName === normalized || pkgName.replace(/^@[^/]+\//u, '') === normalized
    })
    if (matches.length === 0) {
      throw new Error(`dev-web: --scope "${selector}" matched no client plugin or library package`)
    }
    if (matches.length > 1) {
      throw new Error(`dev-web: --scope "${selector}" is ambiguous (${matches.join(', ')}); pass the workspace-relative path`)
    }
    const matched = matches[0]
    if (matched !== undefined) selected.add(matched)
  }

  const scopedPlugins = allDirs.filter(dir => selected.has(dir) && pluginSet.has(dir))
  const scopedLibraries = allDirs.filter(dir => selected.has(dir) && librarySet.has(dir))
  const needsShell = scopedLibraries.length > 0 || scopedPlugins.includes(CLIENT_WEB_PACKAGE_DIR)
  const watchShell = shell === 'always' ? true : shell === 'never' ? false : needsShell
  return { pluginDirs: scopedPlugins, libraryDirs: scopedLibraries, watchShell }
}

/**
 * Resolve the client-face tsconfig file for a single workspace package.
 * @param root - repository root.
 * @param packageDir - workspace-relative package directory.
 * @returns absolute slash-normalized tsconfig path, or undefined if none exists.
 */
export function resolvePackageClientTsconfig(root: string, packageDir: string): string | undefined {
  for (const filename of ['tsconfig.client.json', 'tsconfig.json']) {
    const candidate = resolve(root, packageDir, filename)
    if (existsSync(candidate)) return candidate.split(sep).join('/')
  }
  return undefined
}

/**
 * Render a temporary solution tsconfig referencing only the active scoped packages
 * (and `apps/web` when the shell watcher is active) so `tsc -b --watch` avoids loading
 * the repository-wide aggregate and its test files.
 * @param root - repository root.
 * @param packageDirs - active workspace-relative package directories.
 * @param includeShell - whether to also reference `apps/web/tsconfig.json`.
 * @returns formatted JSON for the temporary solution tsconfig.
 * @throws Error when none of the selected packages expose a tsconfig file.
 */
export function renderScopedTsconfig(
  root: string,
  packageDirs: readonly string[],
  includeShell: boolean,
): string {
  const seen = new Set<string>()
  const references: { path: string }[] = []
  const targets = includeShell ? [...packageDirs, SHELL_DIR] : [...packageDirs]
  for (const dir of targets) {
    const configPath = resolvePackageClientTsconfig(root, dir)
    if (configPath === undefined || seen.has(configPath)) continue
    seen.add(configPath)
    references.push({ path: configPath })
  }
  if (references.length === 0) {
    throw new Error(`dev-web: no tsconfig found for scoped packages (${packageDirs.join(', ')})`)
  }
  return `${JSON.stringify({ files: [], references }, null, 2)}\n`
}

/**
 * Resolve how to launch the `apps/web` Vite watcher without spawning intermediate
 * `pnpm` or `cmd.exe` wrapper processes when the local Vite entrypoint is present.
 * @param root - repository root.
 * @returns command, arguments, and working directory for `vite build --watch`.
 */
export function resolveShellWatchInvocation(root = repoRoot): {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
} {
  const shellCwd = join(root, SHELL_DIR)
  const viteBin = join(shellCwd, 'node_modules', 'vite', 'bin', 'vite.js')
  if (existsSync(viteBin)) {
    return {
      command: process.execPath,
      args: ['--optimize-for-size', viteBin, 'build', '--watch', '--no-emptyOutDir'],
      cwd: shellCwd,
    }
  }
  const fallback = pnpmInvocation(['--filter', SHELL_PACKAGE, 'run', 'watch'])
  return { command: fallback.command, args: fallback.args, cwd: root }
}

/**
 * Start the tsdown watch build used by `pnpm run dev:web`.
 * @param root - repository or fixture root passed to tsdown.
 * @param pluginDirs - workspace-relative package directories to watch.
 * @param pollInterval - optional source-watcher polling interval in milliseconds.
 * @returns live bundles after every watcher has completed its initial build and package-owned post-build hooks.
 */
export async function watchClientPlugins(
  root: string,
  pluginDirs: readonly string[],
  pollInterval?: number,
): Promise<TsdownBundle[]> {
  const { build } = await import('tsdown')
  let resolveInitialBuilds: (() => void) | undefined
  const initialBuilds = new Promise<void>((resolve) => { resolveInitialBuilds = resolve })
  const initialized = new WeakSet<object>()
  const readiness: { expectedBuilds?: number; initializedBuilds: number } = { initializedBuilds: 0 }
  const bundles = await build({
    cwd: root,
    workspace: [...pluginDirs],
    configLoader: 'native',
    watch: true,
    // Workspace hooks override inline hooks; onSuccess runs after each package's build:done work.
    onSuccess: (options) => {
      if (initialized.has(options)) return
      initialized.add(options)
      readiness.initializedBuilds += 1
      if (
        readiness.expectedBuilds !== undefined
        && readiness.initializedBuilds >= readiness.expectedBuilds
      ) resolveInitialBuilds?.()
    },
    ...pollInterval !== undefined
      ? { inputOptions: { watch: { watcher: { usePolling: true, pollInterval } } } }
      : {},
  })
  readiness.expectedBuilds = bundles.length
  if (readiness.initializedBuilds >= readiness.expectedBuilds) resolveInitialBuilds?.()
  await initialBuilds
  return bundles
}

/** Debounce window coalescing rapid editor writes before spawning a per-package tsdown rebuild. */
const ON_DEMAND_DEBOUNCE_MS = 100

/** Maximum number of concurrent short-lived tsdown rebuild processes to bound peak memory. */
const ON_DEMAND_MAX_CONCURRENCY = 2

/**
 * Decide whether a package-relative filesystem change should trigger an on-demand tsdown rebuild.
 * Ignores tsdown's own emitted artifacts under `lib/`, tests, and dependency trees so builds
 * never trigger feedback loops.
 * @param relativePath - changed file path relative to the watched package directory.
 * @returns true when the path is a build input (`src/**`, `lib/types/**`, `package.json`, `tsdown.config.ts`).
 */
export function shouldTriggerOnDemandRebuild(relativePath: string): boolean {
  const normalized = relativePath.split('\\').join('/').replace(/^\.\//u, '')
  if (normalized === '' || normalized.startsWith('node_modules/') || normalized.startsWith('dist/') || normalized.startsWith('coverage/') || normalized.startsWith('tests/')) {
    return false
  }
  if (normalized === 'package.json' || normalized === 'tsdown.config.ts') return true
  if (normalized.startsWith('src/')) return true
  if (normalized.startsWith('lib/types/')) {
    return /\.[cm]?js$/u.test(normalized)
  }
  if (normalized.startsWith('lib/')) return false
  // Root-level source files used by fixture packages (e.g., src.ts).
  return !normalized.endsWith('.map') && !normalized.endsWith('.tsbuildinfo') && /\.(?:[cm]?[jt]sx?|css|json)$/u.test(normalized)
}

/**
 * Resolve how to invoke `tsdown` for a short-lived single-package rebuild without
 * spawning a Windows `.cmd` wrapper when the workspace entrypoint is present.
 * @param root - repository root.
 * @returns command, prefix arguments, and whether to enable `preferLocal`.
 */
export function resolveTsdownInvocation(root = repoRoot): {
  readonly command: string
  readonly prefixArgs: readonly string[]
  readonly local: boolean
} {
  const tsdownBin = join(root, 'node_modules', 'tsdown', 'dist', 'run.mjs')
  if (existsSync(tsdownBin)) {
    return { command: process.execPath, prefixArgs: ['--optimize-for-size', tsdownBin], local: false }
  }
  return { command: 'tsdown', prefixArgs: [], local: true }
}

/**
 * Watch client packages using lightweight native `fs.watch` and spawn short-lived
 * single-package `tsdown` builds on change so Rolldown memory is released immediately
 * after each rebuild.
 * @param root - repository or fixture root.
 * @param pluginDirs - workspace-relative package directories to watch.
 * @param debounceMs - debounce delay in milliseconds before rebuilding a changed package.
 * @param maxConcurrency - maximum number of concurrent rebuild processes.
 * @returns an `AsyncDisposable` handle that closes all watchers and active rebuilds.
 */
export function watchClientPluginsOnDemand(
  root: string,
  pluginDirs: readonly string[],
  debounceMs = ON_DEMAND_DEBOUNCE_MS,
  maxConcurrency = ON_DEMAND_MAX_CONCURRENCY,
): AsyncDisposable {
  const tsdownInvocation = resolveTsdownInvocation(root)
  const watchers: FSWatcher[] = []
  const timers = new Map<string, NodeJS.Timeout>()
  const running = new Set<string>()
  const queued: string[] = []
  const queuedSet = new Set<string>()
  const dirty = new Set<string>()
  const activeChildren = new Set<{ pid: number | undefined; kill: (signal: NodeJS.Signals) => void; done: Promise<unknown> }>()
  let disposed = false

  const pumpQueue = (): void => {
    while (!disposed && activeChildren.size < maxConcurrency && queued.length > 0) {
      const nextDir = queued.shift()
      if (nextDir === undefined) break
      queuedSet.delete(nextDir)
      startBuild(nextDir)
    }
  }

  const enqueueBuild = (dir: string): void => {
    if (disposed) return
    if (running.has(dir)) {
      dirty.add(dir)
      return
    }
    if (queuedSet.has(dir)) return
    queuedSet.add(dir)
    queued.push(dir)
    pumpQueue()
  }

  const startBuild = (dir: string): void => {
    if (disposed) return
    running.add(dir)
    const started = Date.now()
    const packageCwd = resolve(root, dir)
    const child = execa(tsdownInvocation.command, [
      ...tsdownInvocation.prefixArgs,
      '--config-loader', 'native',
    ], {
      cwd: packageCwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      preferLocal: tsdownInvocation.local,
      reject: false,
    })
    child.stdout?.on('data', (chunk: Buffer) => { process.stdout.write(chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { process.stderr.write(chunk) })
    const entry = {
      pid: child.pid,
      kill: (signal: NodeJS.Signals) => { child.kill(signal) },
      done: child.then((result) => {
        activeChildren.delete(entry)
        running.delete(dir)
        if (!disposed) {
          const elapsed = Date.now() - started
          if (result.exitCode === 0) {
            console.log(`dev-web: rebuilt ${dir} in ${String(elapsed)}ms`)
          } else {
            console.error(`dev-web: rebuild failed for ${dir} (exit ${String(result.exitCode ?? null)})`)
          }
          if (dirty.delete(dir)) enqueueBuild(dir)
          else pumpQueue()
        }
      }),
    }
    activeChildren.add(entry)
  }

  const scheduleBuild = (dir: string): void => {
    if (disposed) return
    const existing = timers.get(dir)
    if (existing !== undefined) clearTimeout(existing)
    timers.set(dir, setTimeout(() => {
      timers.delete(dir)
      enqueueBuild(dir)
    }, debounceMs))
  }

  for (const dir of pluginDirs) {
    const absDir = resolve(root, dir)
    const watcher = watch(absDir, { recursive: true }, (_eventType, filename) => {
      if (disposed || filename === null) return
      if (!shouldTriggerOnDemandRebuild(filename)) return
      scheduleBuild(dir)
    })
    watchers.push(watcher)
  }

  return {
    async [Symbol.asyncDispose](): Promise<void> {
      disposed = true
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      queued.length = 0
      queuedSet.clear()
      dirty.clear()
      for (const watcher of watchers) watcher.close()
      watchers.length = 0
      for (const active of activeChildren) {
        terminateProcessTree(active.pid, 'SIGKILL', active.kill)
      }
      await Promise.all([...activeChildren].map(active => active.done))
    },
  }
}

/** One long-lived stage process as the supervisor observes it. */
export interface StageHandle {
  /** Command label used in diagnostics. */
  readonly name: string
  /** Settles with the exit code, or null when a signal ended the stage. */
  readonly exited: Promise<number | null>
  /**
   * Deliver one signal; a no-op once the stage has exited.
   * @param signal - the signal to send.
   */
  kill(signal: NodeJS.Signals): void
}

/** How a requested stop reaches the stages. */
export interface StageStop {
  /** Signal sent to every live stage first; omitted when the terminal already delivered SIGINT to them. */
  readonly signal?: NodeJS.Signals | undefined
  /** Milliseconds to wait for exits before escalating to SIGTERM, and again before SIGKILL. */
  readonly graceMs: number
}

/**
 * Own the live stages: report a stage that exits before a stop was requested,
 * and on a requested stop signal, wait, and escalate until every stage has exited.
 */
export class StageSupervisor {
  private readonly live = new Set<StageHandle>()
  private stopping = false
  private readonly onStale: (stage: string, code: number | null) => void

  /**
   * @param onStale - receives the stage name and exit code when a stage exits before a stop was requested.
   */
  constructor(onStale: (stage: string, code: number | null) => void) {
    this.onStale = onStale
  }

  /**
   * Track one started stage until it exits.
   * @param stage - the stage to supervise.
   */
  add(stage: StageHandle): void {
    this.live.add(stage)
    void stage.exited.then((code) => {
      this.live.delete(stage)
      if (!this.stopping) this.onStale(stage.name, code)
    })
  }

  /**
   * Stop every live stage and resolve once all of them have exited.
   * @param stop - initial signal and the grace period between escalation steps.
   */
  async stop(stop: StageStop): Promise<void> {
    this.stopping = true
    const escalation: (NodeJS.Signals | undefined)[] = [stop.signal]
    if (stop.signal !== 'SIGTERM') escalation.push('SIGTERM')
    for (const signal of escalation) {
      if (this.live.size === 0) return
      if (signal !== undefined) for (const stage of this.live) stage.kill(signal)
      await this.settled(stop.graceMs)
    }
    for (const stage of this.live) stage.kill('SIGKILL')
    await Promise.all([...this.live].map(stage => stage.exited))
  }

  private async settled(graceMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      Promise.all([...this.live].map(stage => stage.exited)),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, graceMs) }),
    ])
    clearTimeout(timer)
  }
}

/**
 * Grace period per escalation step. `dsh web` gives its plugin tree five seconds
 * to dispose after the first signal; escalating earlier would turn the graceful
 * drain into a forced exit.
 */
const STOP_GRACE_MS = 6_000

/**
 * Resolve how to launch `tsc` without spawning a Windows `.cmd` wrapper when the
 * workspace TypeScript entrypoint is present.
 * @param root - repository root.
 * @returns command, prefix arguments, and whether to enable `preferLocal`.
 */
export function resolveTscInvocation(root = repoRoot): {
  readonly command: string
  readonly prefixArgs: readonly string[]
  readonly local: boolean
} {
  const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  if (existsSync(tscBin)) {
    return { command: process.execPath, prefixArgs: ['--optimize-for-size', tscBin], local: false }
  }
  return { command: 'tsc', prefixArgs: [], local: true }
}

/**
 * Terminate a spawned child process and its descendant tree.
 * On Windows, `child.kill()` only terminates the direct child handle and leaves
 * grandchildren (such as esbuild under vite) orphaned, so `taskkill /T` is used.
 * @param pid - child process id when still known.
 * @param signal - requested termination signal.
 * @param fallbackKill - direct child kill fallback for non-Windows or missing pid.
 */
export function terminateProcessTree(
  pid: number | undefined,
  signal: NodeJS.Signals,
  fallbackKill: (signal: NodeJS.Signals) => void,
): void {
  if (process.platform === 'win32' && pid !== undefined) {
    const args = signal === 'SIGKILL'
      ? ['/PID', String(pid), '/T', '/F']
      : ['/PID', String(pid), '/T']
    void execa('taskkill', args, { reject: false, stdio: 'ignore' })
    if (signal === 'SIGKILL') fallbackKill(signal)
    return
  }
  fallbackKill(signal)
}

/**
 * Spawn one long-lived stage with inherited stdio and hand it to the supervisor.
 * @param supervisor - owner that reports an unexpected exit and stops the stage on shutdown.
 * @param name - command label used in diagnostics.
 * @param command - executable, resolved from the workspace bins when `local` is set.
 * @param args - command arguments.
 * @param local - whether to resolve `command` from the workspace's installed bins.
 * @param cwd - working directory for the spawned process; defaults to the repository root.
 */
function spawnStage(
  supervisor: StageSupervisor,
  name: string,
  command: string,
  args: readonly string[],
  local: boolean,
  cwd = repoRoot,
): void {
  const child = execa(command, [...args], {
    cwd,
    stdio: 'inherit',
    preferLocal: local,
    reject: false,
  })
  supervisor.add({
    name,
    exited: child.then(result => result.exitCode ?? null),
    kill(signal) {
      terminateProcessTree(child.pid, signal, (s) => { child.kill(s) })
    },
  })
}

/**
 * Build every repository artifact, without the aggregate test and script
 * typechecks, with the launch environment untouched:
 * `scripts/build.ts` samples the public client values itself.
 * @returns the build's exit code, or null when a signal ended it.
 */
async function runBuild(): Promise<number | null> {
  const invocation = pnpmInvocation(['run', 'build:artifacts'])
  const result = await execa(invocation.command, invocation.args, { cwd: repoRoot, stdio: 'inherit', reject: false })
  return result.exitCode ?? null
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  let options: DevWebArguments
  try {
    options = parseDevWebArguments(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error('dev-web: usage: pnpm run dev:web [--skip-build] [--no-serve] [--poll[=ms]] [--watch-mode <ondemand|resident>] [--scope <pkg>[,<pkg>...]]... [--with-shell|--no-shell] [--isolate <entry-id>[:mode]]... [dsh web arguments]')
    process.exit(1)
  }

  // Shutdown is requested once, by a terminal signal or by a stage exiting on
  // its own; `signal` stays unset for SIGINT because the terminal's process
  // group already delivered it to every stage.
  const shutdown = Promise.withResolvers<number>()
  const requested: { code?: number; signal?: NodeJS.Signals } = {}
  const shutdownRequested = (): boolean => requested.code !== undefined
  const requestShutdown = (code: number, signal: NodeJS.Signals | undefined): void => {
    if (shutdownRequested()) return
    requested.code = code
    if (signal !== undefined) requested.signal = signal
    shutdown.resolve(code)
  }
  const supervisor = new StageSupervisor((stage, code) => {
    console.error(`dev-web: ${stage} exited (code ${String(code)}); stopping the other stages`)
    requestShutdown(1, 'SIGTERM')
  })
  // Persistent listeners, not `once`: the tsdown watchers bundle signal-exit,
  // which re-raises a signal whenever it finds no other listener left and would
  // terminate this process in the middle of the teardown below.
  process.on('SIGINT', () => { requestShutdown(130, undefined) })
  process.on('SIGTERM', () => { requestShutdown(0, 'SIGTERM') })

  const buildExit = options.skipBuild ? 0 : await runBuild()
  if (shutdownRequested()) process.exit(await shutdown.promise)
  if (buildExit !== 0) {
    console.error(`dev-web: pnpm run build:artifacts exited (code ${String(buildExit)})`)
    process.exit(1)
  }

  const buildEnvironment = devWebBuildEnvironment(repoRoot, process.env)
  for (const name of Object.keys(process.env)) {
    if (name === CLIENT_BUILD_PROFILE_SELECTOR || name.startsWith('DSH_CLIENT_')) {
      Reflect.deleteProperty(process.env, name)
    }
  }
  for (const [name, value] of Object.entries(buildEnvironment)) {
    if (name.startsWith('DSH_CLIENT_') && value !== undefined) process.env[name] = value
  }

  const allPluginDirs = discoverPluginDirs()
  const allLibraryDirs = discoverLibraryDirs()
  if (allPluginDirs.length === 0) {
    console.error('dev-web: no dsh.client (platform "web") packages found under packages/')
    process.exit(1)
  }
  if (allLibraryDirs.length === 0) {
    console.error('dev-web: no client-preset library packages found under packages/ — the compile shell links their lib products, so an empty set means the discovery predicate is stale')
    process.exit(1)
  }

  let targets: ScopedWatchTargets
  try {
    targets = resolveScopedTargets(repoRoot, allPluginDirs, allLibraryDirs, options.scopes, options.shell)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
  const { pluginDirs, libraryDirs, watchShell } = targets
  const watchedDirs = [...pluginDirs, ...libraryDirs]
  const isScoped = options.scopes.length > 0

  const tempDirs: string[] = []
  const cleanupTempDirs = (): void => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
    tempDirs.length = 0
  }
  process.once('exit', cleanupTempDirs)

  let typeProgram = CLIENT_TYPE_PROGRAM
  let typeProgramLabel = CLIENT_TYPE_PROGRAM
  if (isScoped) {
    try {
      const tsconfigDir = mkdtempSync(join(tmpdir(), 'dsh-dev-web-tsconfig-'))
      tempDirs.push(tsconfigDir)
      typeProgram = join(tsconfigDir, 'tsconfig.scoped.json')
      writeFileSync(typeProgram, renderScopedTsconfig(repoRoot, watchedDirs, watchShell))
      typeProgramLabel = `scoped (${String(watchedDirs.length)} pkgs${watchShell ? ' + shell' : ''})`
    } catch (error) {
      cleanupTempDirs()
      console.error(error instanceof Error ? error.message : error)
      process.exit(1)
    }
  }

  let bundles: TsdownBundle[] = []
  let onDemandWatcher: AsyncDisposable | undefined
  let exitCode = 1
  try {
    // tsc has no polling interval flag, so `--poll` selects its fixed-interval
    // watchers rather than an interval. Dropping that translation leaves tsc
    // natively watching on a network mount where inotify never fires: it stops
    // re-emitting lib/types, and the two later stages then rebuild forever from
    // stale input without printing anything.
    const tscInvocation = resolveTscInvocation(repoRoot)
    spawnStage(supervisor, `tsc -b ${typeProgramLabel} --watch`, tscInvocation.command, [
      ...tscInvocation.prefixArgs,
      '-b', typeProgram, '--watch', '--preserveWatchOutput',
      ...options.pollInterval !== undefined
        ? ['--watchFile', 'fixedPollingInterval', '--watchDirectory', 'fixedPollingInterval']
        : [],
    ], tscInvocation.local)

    if (options.watchMode === 'ondemand') {
      // Lightweight native fs.watch: spawns short-lived single-package tsdown builds on change
      // so Rolldown memory returns to the OS immediately instead of staying resident per package.
      onDemandWatcher = watchClientPluginsOnDemand(repoRoot, watchedDirs)
    } else {
      // tsdown's initial builds are awaited before the dist watcher starts so vite's
      // first build reads current lib bundles rather than whatever the last full
      // build left. Its own watch then covers later lib rewrites — those files are
      // in its module graph.
      bundles = await watchClientPlugins(repoRoot, watchedDirs, options.pollInterval)
    }
    if (!shutdownRequested()) {
      if (watchShell) {
        // Run vite from apps/web so `resolve.dedupe` resolves react from that root,
        // invoking vite directly when present to avoid extra pnpm/cmd.exe wrapper processes.
        const shellWatch = resolveShellWatchInvocation(repoRoot)
        spawnStage(supervisor, 'vite build --watch', shellWatch.command, shellWatch.args, false, shellWatch.cwd)
      }
      // The same launch vector as the root `dsh` script, so the served Host runs
      // from source exactly as `pnpm dsh web` would.
      if (options.serve) {
        const isolationArgs: string[] = []
        if (options.isolate.length > 0) {
          const isolationDir = mkdtempSync(join(tmpdir(), 'dsh-dev-web-isolation-'))
          tempDirs.push(isolationDir)
          const overlay = join(isolationDir, 'client-isolation.overlay.yml')
          writeFileSync(overlay, renderIsolationOverlay(options.isolate))
          isolationArgs.push('--patch', overlay)
          console.log(`dev-web: client isolation ${options.isolate.map(({ entryId, mode }) => `${entryId}=${mode}`).join(', ')} through ${overlay}`)
        }
        spawnStage(supervisor, 'dsh web', process.execPath, [
          '--heapsnapshot-near-heap-limit=1', '--report-on-fatalerror',
          '--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', ...options.appArgs, ...isolationArgs,
        ], false)
      }
      console.log(
        `dev-web: watching ${String(pluginDirs.length)} dsh.client plugin packages`
        + ` and ${String(libraryDirs.length)} statically linked library packages`
        + (isScoped ? ' (scoped)' : '')
        + (options.pollInterval !== undefined ? ` (polling ${String(options.pollInterval)}ms)` : ` (native ${options.watchMode})`)
        + `, plus tsc -b ${typeProgramLabel}`
        + (watchShell ? ` and the ${SHELL_PACKAGE} dist build` : ' (shell vite watch skipped)')
        + (options.serve ? ', serving through dsh web' : '')
        + ':\n  '
        + watchedDirs.join('\n  '),
      )
    }

    exitCode = await shutdown.promise
  } finally {
    await supervisor.stop({ signal: shutdownRequested() ? requested.signal : 'SIGTERM', graceMs: STOP_GRACE_MS })
    if (onDemandWatcher !== undefined) await onDemandWatcher[Symbol.asyncDispose]()
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    cleanupTempDirs()
  }
  process.exit(exitCode)
}

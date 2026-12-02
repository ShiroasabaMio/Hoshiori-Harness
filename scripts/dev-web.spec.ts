import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TsdownBundle } from 'tsdown'
import { writeClientBuildRecord } from './client-build-environment.ts'
import {
  devWebBuildEnvironment,
  discoverLibraryDirs,
  discoverPluginDirs,
  parseDevWebArguments,
  renderIsolationOverlay,
  renderScopedTsconfig,
  resolvePackageClientTsconfig,
  resolveScopedTargets,
  resolveShellWatchInvocation,
  resolveTsdownInvocation,
  resolveTscInvocation,
  shouldTriggerOnDemandRebuild,
  StageSupervisor,
  watchClientPlugins,
  watchClientPluginsOnDemand,
} from './dev-web.ts'
import type { StageHandle } from './dev-web.ts'

/** A stage double that exits only on the listed signals or an explicit exit code. */
function fakeStage(name: string, exitOn: readonly NodeJS.Signals[]): {
  handle: StageHandle
  signals: NodeJS.Signals[]
  exit: (code: number) => void
} {
  const exit = Promise.withResolvers<number | null>()
  const signals: NodeJS.Signals[] = []
  return {
    handle: {
      name,
      exited: exit.promise,
      kill(signal) {
        signals.push(signal)
        if (exitOn.includes(signal)) exit.resolve(null)
      },
    },
    signals,
    exit: (code) => { exit.resolve(code) },
  }
}

describe('StageSupervisor', () => {
  it('reports a stage that exits on its own', async () => {
    const stale: [string, number | null][] = []
    const supervisor = new StageSupervisor((name, code) => { stale.push([name, code]) })
    const tsc = fakeStage('tsc', ['SIGTERM'])
    supervisor.add(tsc.handle)
    tsc.exit(2)
    await tsc.handle.exited
    expect(stale).toEqual([['tsc', 2]])
  })

  it('forwards one signal, escalates survivors after the grace period, and reports none of them', async () => {
    const stale: string[] = []
    const supervisor = new StageSupervisor((name) => { stale.push(name) })
    const polite = fakeStage('vite', ['SIGTERM'])
    const stubborn = fakeStage('dsh web', ['SIGKILL'])
    supervisor.add(polite.handle)
    supervisor.add(stubborn.handle)
    await supervisor.stop({ signal: 'SIGTERM', graceMs: 20 })
    expect(polite.signals).toEqual(['SIGTERM'])
    expect(stubborn.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(stale).toEqual([])
  })

  it('waits for stages the terminal already interrupted before signaling survivors', async () => {
    const supervisor = new StageSupervisor(() => { throw new Error('unexpected stale report') })
    const interrupted = fakeStage('tsdown', [])
    const survivor = fakeStage('dsh web', ['SIGTERM'])
    supervisor.add(interrupted.handle)
    supervisor.add(survivor.handle)
    const stopping = supervisor.stop({ graceMs: 20 })
    interrupted.exit(130)
    await stopping
    expect(interrupted.signals).toEqual([])
    expect(survivor.signals).toEqual(['SIGTERM'])
  })
})

describe('parseDevWebArguments', () => {
  it('builds, serves, and watches natively in ondemand mode by default', () => {
    expect(parseDevWebArguments([])).toEqual({
      skipBuild: false,
      serve: true,
      pollInterval: undefined,
      appArgs: [],
      isolate: [],
      scopes: [],
      shell: 'auto',
      watchMode: 'ondemand',
    })
  })

  it('reads the polling interval with its 500ms default and switches watchMode to resident', () => {
    expect(parseDevWebArguments(['--poll'])).toMatchObject({ pollInterval: 500, watchMode: 'resident' })
    expect(parseDevWebArguments(['--poll=250'])).toMatchObject({ pollInterval: 250, watchMode: 'resident' })
  })

  it.each(['--poll=abc', '--poll=0', '--poll=-5', '--poll=1.5'])('rejects the polling interval %s', (flag) => {
    expect(() => parseDevWebArguments([flag])).toThrow(`invalid --poll interval "${flag}"`)
  })

  it('separates its own flags from the arguments forwarded to dsh web', () => {
    expect(parseDevWebArguments(['--skip-build', '--poll', '--no-open', '--port', '8080'])).toEqual({
      skipBuild: true,
      serve: true,
      pollInterval: 500,
      appArgs: ['--no-open', '--port', '8080'],
      isolate: [],
      scopes: [],
      shell: 'auto',
      watchMode: 'resident',
    })
  })

  it('supports explicit --watch-mode and rejects --poll with ondemand', () => {
    expect(parseDevWebArguments(['--watch-mode', 'resident']).watchMode).toBe('resident')
    expect(parseDevWebArguments(['--watch-mode=ondemand']).watchMode).toBe('ondemand')
    expect(() => parseDevWebArguments(['--watch-mode=fast'])).toThrow('--watch-mode must be ondemand or resident')
    expect(() => parseDevWebArguments(['--poll', '--watch-mode=ondemand'])).toThrow('--poll requires --watch-mode=resident')
  })

  it('collects --scope selectors across repeated and comma-separated flags', () => {
    expect(parseDevWebArguments([
      '--scope', 'ui-theme',
      '--scope=ui-settings-general,ui-theme',
      '--scope', 'changed',
      '--with-shell',
    ])).toMatchObject({
      scopes: ['ui-theme', 'ui-settings-general', 'changed'],
      shell: 'always',
    })
  })

  it.each([
    ['--scope', '--scope needs a package selector'],
    ['--scope=', '--scope needs a package selector'],
    ['--scope=ui-theme,', '--scope needs a package selector'],
  ])('rejects malformed scope flag %s', (flag, message) => {
    expect(() => parseDevWebArguments([flag])).toThrow(message)
  })

  it('rejects combining --with-shell and --no-shell', () => {
    expect(() => parseDevWebArguments(['--with-shell', '--no-shell']))
      .toThrow('--with-shell and --no-shell cannot be combined')
  })

  it('runs only the rebuild watchers with --no-serve', () => {
    expect(parseDevWebArguments(['--no-serve', '--skip-build'])).toMatchObject({ serve: false, skipBuild: true })
  })

  it('ignores the separator pnpm run forwards verbatim', () => {
    expect(parseDevWebArguments(['--', '--no-open']).appArgs).toEqual(['--no-open'])
    expect(parseDevWebArguments(['--no-serve', '--'])).toMatchObject({ serve: false, appArgs: [] })
  })

  it('rejects dsh web arguments when no server is started', () => {
    expect(() => parseDevWebArguments(['--no-serve', '--no-open'])).toThrow('--no-serve leaves no dsh web process for --no-open')
  })

  it('collects --isolate requests in order with the script mode as default', () => {
    expect(parseDevWebArguments(['--isolate', 'ui-schedule', '--no-open', '--isolate=panel:style', '--isolate', 'tools:scriptandstyle', '--isolate=menu:script'])).toMatchObject({
      appArgs: ['--no-open'],
      isolate: [{ entryId: 'ui-schedule', mode: 'script' }, { entryId: 'panel', mode: 'style' }, { entryId: 'tools', mode: 'scriptandstyle' }, { entryId: 'menu', mode: 'script' }],
    })
  })

  it.each([
    ['--isolate', 'needs a Loader entry id'],
    ['--isolate=', 'needs a Loader entry id'],
    ['--isolate=:script', 'needs a Loader entry id'],
    ['--isolate=ui-schedule:shadow', 'mode must be script, style, or scriptandstyle, received "shadow"'],
    ['--isolate=ui-schedule:', 'mode must be script, style, or scriptandstyle, received ""'],
  ])('rejects the isolation request %s', (flag, message) => {
    expect(() => parseDevWebArguments([flag])).toThrow(message)
  })

  it('rejects an entry isolated twice and isolation without a server', () => {
    expect(() => parseDevWebArguments(['--isolate=ui-schedule', '--isolate=ui-schedule:script']))
      .toThrow('--isolate names entry "ui-schedule" more than once')
    expect(() => parseDevWebArguments(['--isolate', '--no-open'])).toThrow('needs a Loader entry id')
    expect(() => parseDevWebArguments(['--no-serve', '--isolate=ui-schedule'])).toThrow('--no-serve leaves no dsh web process for --isolate')
  })
})

it('renders one entry patch per isolation request', () => {
  const { isolate } = parseDevWebArguments(['--isolate=ui-schedule', '--isolate=forge-panel:style', '--isolate', 'tools:scriptandstyle'])
  expect(renderIsolationOverlay(isolate)).toBe([
    '# Generated by scripts/dev-web.ts --isolate; removed when dev-web exits.',
    '- id: "ui-schedule"',
    '  __unstable_enable_client_isolation: script',
    '- id: "forge-panel"',
    '  __unstable_enable_client_isolation: style',
    '- id: "tools"',
    '  __unstable_enable_client_isolation: scriptandstyle',
    '',
  ].join('\n'))
})

it('samples one local environment at startup without validating watcher outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-environment-'))
  try {
    await mkdir(join(root, 'apps/web/dist'), { recursive: true })
    await mkdir(join(root, 'packages/client/example/lib'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    await writeFile(join(root, 'apps/web/dist/index.html'), '<main></main>')
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = {}\n')
    writeClientBuildRecord(root, {
      DSH_CLIENT_BUILD_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'fffffff',
      DSH_CLIENT_TITLE: 'DeepSeek Harness',
      DSH_CLIENT_VERSION: '1.2.2',
    })
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = { changed: true }\n')

    expect(devWebBuildEnvironment(root, {
      PATH: '/bin',
      DSH_BUILD_CLIENT_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
    })).toEqual({
      PATH: '/bin',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
      DSH_CLIENT_VERSION: '1.2.3',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers dsh.client packages with sibling roles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-discovery-'))
  try {
    const current = join(root, 'packages', 'client', 'current')
    await mkdir(current, { recursive: true })
    await writeFile(join(current, 'package.json'), JSON.stringify({
      dsh: {
        bundle: { patch: './cordis.patch.yml' },
        client: { platform: 'web' },
        profile: { bundles: [] },
      },
    }))

    expect(discoverPluginDirs(root)).toEqual(['packages/client/current'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers client-preset packages the shell links, excluding loader-delivered and test infrastructure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-library-'))
  try {
    const write = async (dir: string, manifest: unknown, config: string): Promise<void> => {
      await mkdir(join(root, dir), { recursive: true })
      await writeFile(join(root, dir, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(root, dir, 'tsdown.config.ts'), config)
    }
    const clientPreset = "import { clientLibrary } from '../tsdown.client.ts'\nexport default clientLibrary(import.meta.dirname, [])\n"

    // Linked by the compile shell: client preset, no loader-delivered half.
    await write('packages/client/linked', {}, clientPreset)
    // Loader-delivered: discoverPluginDirs owns it, so it must not appear twice.
    await write('packages/client/delivered', { dsh: { client: { platform: 'web' } } }, clientPreset)
    // Test infrastructure builds through the preset but never enters the shell graph.
    await write('packages/test-support/harness', {}, clientPreset)
    // Host package with its own config: not a client-face build at all.
    await write('packages/host/server', {}, "import { defineConfig } from 'tsdown'\nexport default defineConfig({})\n")

    expect(discoverLibraryDirs(root)).toEqual(['packages/client/linked'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rebuilds a client-plugin bundle after its source changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-watch-'))
  let bundles: TsdownBundle[] = []
  try {
    await symlink(join(import.meta.dirname, '..', 'node_modules'), join(root, 'node_modules'), 'junction')
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@dsh-test/dev-web-watch', private: true, type: 'module' }))
    await writeFile(join(root, 'tsdown.config.ts'), `
import { defineConfig } from 'tsdown'
export default defineConfig({
  entry: { client: 'src.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', dts: false, clean: false,
  outputOptions: { entryFileNames: 'client.js' },
  hooks: { 'build:done': async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(new URL('./hook-complete', import.meta.url), 'ready')
  } },
})
`)
    const sourcePath = join(root, 'src.ts')
    const bundlePath = join(root, 'lib/client.js')
    await writeFile(sourcePath, 'export const version = "watch-v1"\n')
    bundles = await watchClientPlugins(root, ['.'], 50)
    expect(await readFile(bundlePath, 'utf8')).toContain('watch-v1')
    expect(await readFile(join(root, 'hook-complete'), 'utf8')).toBe('ready')

    await new Promise(resolve => setTimeout(resolve, 1_000))
    await writeFile(sourcePath, `export const version = "watch-v2-${'x'.repeat(100)}"\n`)
    await expect.poll(async () => (await readFile(bundlePath, 'utf8')).includes('watch-v2-'), {
      timeout: 10_000,
    }).toBe(true)
  } finally {
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    await rm(root, { recursive: true, force: true })
  }
}, 20_000)

describe('scoped dev-web helpers', () => {
  it('narrows plugins and skips shell watch automatically when only dynamic plugins are scoped', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-scope-'))
    try {
      await mkdir(join(root, 'packages/client/ui-theme'), { recursive: true })
      await mkdir(join(root, 'packages/client/ui-settings-general'), { recursive: true })
      await mkdir(join(root, 'packages/client/linked-lib'), { recursive: true })
      await writeFile(join(root, 'packages/client/ui-theme/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-theme' }))
      await writeFile(join(root, 'packages/client/ui-settings-general/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-settings-general' }))
      await writeFile(join(root, 'packages/client/linked-lib/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-linked-lib' }))

      const plugins = ['packages/client/ui-theme', 'packages/client/ui-settings-general']
      const libs = ['packages/client/linked-lib']

      expect(resolveScopedTargets(root, plugins, libs, ['ui-theme', '@deepseek-ai/dsh-client-ui-settings-general'], 'auto')).toEqual({
        pluginDirs: plugins,
        libraryDirs: [],
        watchShell: false,
      })
      expect(resolveScopedTargets(root, plugins, libs, ['linked-lib'], 'auto')).toEqual({
        pluginDirs: [],
        libraryDirs: libs,
        watchShell: true,
      })
      expect(resolveScopedTargets(root, plugins, libs, ['ui-theme'], 'always').watchShell).toBe(true)
      expect(resolveScopedTargets(root, plugins, libs, [], 'never').watchShell).toBe(false)
      expect(() => resolveScopedTargets(root, plugins, libs, ['nonexistent'], 'auto'))
        .toThrow('--scope "nonexistent" matched no client plugin or library package')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('renders a temporary scoped tsconfig preferring tsconfig.client.json over tsconfig.json', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-tsconfig-'))
    try {
      await mkdir(join(root, 'packages/client/ui-theme'), { recursive: true })
      await mkdir(join(root, 'packages/client/ui-slots'), { recursive: true })
      await mkdir(join(root, 'apps/web'), { recursive: true })
      await writeFile(join(root, 'packages/client/ui-theme/tsconfig.client.json'), '{}\n')
      await writeFile(join(root, 'packages/client/ui-theme/tsconfig.json'), '{}\n')
      await writeFile(join(root, 'packages/client/ui-slots/tsconfig.json'), '{}\n')
      await writeFile(join(root, 'apps/web/tsconfig.json'), '{}\n')

      expect(resolvePackageClientTsconfig(root, 'packages/client/ui-theme')).toMatch(/packages\/client\/ui-theme\/tsconfig\.client\.json$/u)
      expect(resolvePackageClientTsconfig(root, 'packages/client/ui-slots')).toMatch(/packages\/client\/ui-slots\/tsconfig\.json$/u)

      const parsed = JSON.parse(renderScopedTsconfig(root, ['packages/client/ui-theme', 'packages/client/ui-slots'], true)) as {
        files: string[]
        references: { path: string }[]
      }
      expect(parsed.files).toEqual([])
      expect(parsed.references.map(ref => ref.path)).toEqual([
        resolvePackageClientTsconfig(root, 'packages/client/ui-theme'),
        resolvePackageClientTsconfig(root, 'packages/client/ui-slots'),
        resolvePackageClientTsconfig(root, 'apps/web'),
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('resolves direct vite and tsc node entrypoints when installed in the workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-bins-'))
    try {
      await mkdir(join(root, 'apps/web/node_modules/vite/bin'), { recursive: true })
      await mkdir(join(root, 'node_modules/typescript/bin'), { recursive: true })
      await writeFile(join(root, 'apps/web/node_modules/vite/bin/vite.js'), '')
      await writeFile(join(root, 'node_modules/typescript/bin/tsc'), '')

      const shellWatch = resolveShellWatchInvocation(root)
      expect(shellWatch.command).toBe(process.execPath)
      expect(shellWatch.args[0]).toBe('--optimize-for-size')
      expect(shellWatch.args[1]).toMatch(/vite[\\/]bin[\\/]vite\.js$/u)
      expect(shellWatch.cwd).toBe(join(root, 'apps/web'))

      const tscWatch = resolveTscInvocation(root)
      expect(tscWatch.command).toBe(process.execPath)
      expect(tscWatch.prefixArgs[0]).toBe('--optimize-for-size')
      expect(tscWatch.prefixArgs[1]).toMatch(/typescript[\\/]bin[\\/]tsc$/u)
      expect(tscWatch.local).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('filters on-demand rebuild inputs and ignores tsdown output artifacts', () => {
    expect(shouldTriggerOnDemandRebuild('src/client/index.ts')).toBe(true)
    expect(shouldTriggerOnDemandRebuild('src\\styles\\theme.css')).toBe(true)
    expect(shouldTriggerOnDemandRebuild('lib/types/index.js')).toBe(true)
    expect(shouldTriggerOnDemandRebuild('package.json')).toBe(true)
    expect(shouldTriggerOnDemandRebuild('tsdown.config.ts')).toBe(true)
    expect(shouldTriggerOnDemandRebuild('lib/client.js')).toBe(false)
    expect(shouldTriggerOnDemandRebuild('lib/client.js.map')).toBe(false)
    expect(shouldTriggerOnDemandRebuild('lib/types/index.d.ts')).toBe(false)
    expect(shouldTriggerOnDemandRebuild('lib/tsconfig.client.tsbuildinfo')).toBe(false)
    expect(shouldTriggerOnDemandRebuild('tests/foo.spec.ts')).toBe(false)
    expect(shouldTriggerOnDemandRebuild('node_modules/pkg/index.js')).toBe(false)
  })

  it('rebuilds a package on demand when its source changes and exits cleanly', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-ondemand-'))
    let watcher: AsyncDisposable | undefined
    try {
      await symlink(join(import.meta.dirname, '..', 'node_modules'), join(root, 'node_modules'), 'junction')
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@dsh-test/dev-web-ondemand', private: true, type: 'module' }))
      await writeFile(join(root, 'tsdown.config.ts'), `
import { defineConfig } from 'tsdown'
export default defineConfig({
  entry: { client: 'src.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', dts: false, clean: false,
  outputOptions: { entryFileNames: 'client.js' },
})
`)
      const sourcePath = join(root, 'src.ts')
      const bundlePath = join(root, 'lib/client.js')
      await writeFile(sourcePath, 'export const version = "ondemand-v1"\n')

      expect(resolveTsdownInvocation(root).command).toBe(process.execPath)
      watcher = watchClientPluginsOnDemand(root, ['.'], 40)

      await new Promise(resolve => setTimeout(resolve, 150))
      await writeFile(sourcePath, 'export const version = "ondemand-v2"\n')
      await expect.poll(async () => {
        try {
          return (await readFile(bundlePath, 'utf8')).includes('ondemand-v2')
        } catch {
          return false
        }
      }, { timeout: 15_000 }).toBe(true)
    } finally {
      if (watcher !== undefined) await watcher[Symbol.asyncDispose]()
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)
})

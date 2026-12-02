/** Build and launch the Windows desktop product from the repository. */
import { spawn } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { materializeStagedLinks } from '../../../scripts/build-exe-for-python-sdk-staging.ts'
import { downloadNodeRuntime } from '../../../scripts/primary-runtime/prepare.ts'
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
    const node = join(directory, 'node')
    await downloadNodeRuntime('win-x64', node, join(artifacts, 'hoshiori-downloads'))
    await run(process.execPath, [pnpm, '--filter', '@deepseek-ai/hoshiori-desktop', 'deploy', '--prod',
      '--config.allow-unused-patches=true', '--config.node-linker=hoisted',
      `--config.pnpmfile=${join(root, 'scripts/python-runtime-deploy.pnpmfile.mjs')}`,
      '--config.link-workspace-packages=true', '--config.hoist-workspace-packages=false', payload], root)
    await materializeStagedLinks(payload)
    const nodeExe = join(payload, 'node.exe')
    await cp(join(node, 'bin', 'node.exe'), nodeExe)
    await run(nodeExe, ['--test', join(app, 'tests', 'core.test.mjs')], directory,
      { ...process.env, HOSHIORI_CORE_ENTRY: join(payload, 'core.mjs') })
    const config = join(directory, 'bundle.json')
    await writeFile(config, JSON.stringify({ bundle: { resources: { [payload]: 'runtime/' } } }), 'utf8')
    const tauriEnv = await resolveNsisEnv(process.env)
    await run(process.execPath, [require.resolve('@tauri-apps/cli/tauri.js'), 'build', '--config', config, ...process.argv.slice(3)], app, tauriEnv)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

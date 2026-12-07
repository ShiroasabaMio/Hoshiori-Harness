/** The private Windows launcher starts this DSH profile over inherited pipes. */
import { mkdir } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  initProfile,
  loadLayeredEnv,
  loadProfileDirectory,
  readProfileManifest,
  reportSkippedBundles,
  resolveProfileDir,
  writeProfileBundles,
} from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import * as DesktopAuthentication from '@deepseek-ai/dsh-host-authentication-desktop'
import { fileURLToPath } from 'node:url'

const HOSHIORI_BUNDLES = [
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-hoshiori-app',
]
const installAnchor = fileURLToPath(new URL('./package.json', import.meta.url))

function prepareHoshioriProfile() {
  const profileDir = resolveProfileDir('web', resolveDshHome())
  initProfile(profileDir, HOSHIORI_BUNDLES)
  const manifest = readProfileManifest('hoshiori', profileDir)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  if (!bundles.includes('@deepseek-ai/dsh-hoshiori-app')) {
    writeProfileBundles(profileDir, manifest, [...bundles, '@deepseek-ai/dsh-hoshiori-app'])
  }
  const profile = loadProfileDirectory('hoshiori', profileDir, installAnchor)
  reportSkippedBundles('hoshiori', profile)
  return profile
}

const runnerSelection = process.env.DSH_SUBPROCESS_RUNNER
if (runnerSelection === undefined) {
  if (process.argv[2] === '--profile-backup') {
    const { runProfileBackup } = await import('./scripts/profile-backup.mjs')
    await runProfileBackup(process.argv.slice(3))
  } else {
    await runDesktopCore()
  }
} else {
  Reflect.deleteProperty(process.env, 'DSH_SUBPROCESS_RUNNER')
  const { runSelectedSubprocessRunner } = await import('@deepseek-ai/dsh-subprocess-local/runner')
  await runSelectedSubprocessRunner(runnerSelection)
}

async function runDesktopCore() {
  const protocol = 'hoshiori-core/1'
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const messages = input[Symbol.asyncIterator]()
  const send = (event) => process.stdout.write(`${protocol} ${JSON.stringify(event)}\n`)
  let stopping = false
  let shutdown
  let stopTimer

  function check(origin, headers) {
    return new Promise((resolve, reject) => {
      const check = request(origin, { headers, signal: AbortSignal.timeout(5000) }, response => {
        response.resume()
        resolve(response.statusCode)
      })
      check.on('error', reject)
      check.end()
    })
  }

  async function stop() {
    stopping = true
    stopTimer ??= setTimeout(() => process.exit(1), 6500).unref()
    if (shutdown === undefined) return
    await shutdown.shutdown(0)
    input.close()
    process.stdin.pause()
    process.exit(0)
  }

  try {
    const first = await messages.next()
    if (first.done) throw new Error('Missing parent startup message')
    const start = JSON.parse(first.value)
    if (start?.protocol !== protocol || start.type !== 'start' || typeof start.secret !== 'string'
      || !/^[A-Za-z0-9_-]{43}$/u.test(start.secret)
      || typeof start.host !== 'string' || !/^127\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4])(?:\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4])){2}$/u.test(start.host)) throw new Error('Invalid parent startup message')
    const watchParent = async () => {
      const next = await messages.next()
      if (!next.done) {
        const message = JSON.parse(next.value)
        if (message?.protocol !== protocol || message.type !== 'shutdown') throw new Error('Invalid parent control message')
      }
      await stop()
    }
    void watchParent().catch(() => { void stop() })
    const profile = prepareHoshioriProfile()
    const application = await runProfile({
      profile: 'web',
      resolvedProfile: { profile, installAnchor },
      environment: loadLayeredEnv('hoshiori'),
      patchFiles: [
        fileURLToPath(new URL('./desktop.patch.yml', import.meta.url)),
      ],
      args: ['--no-open', '--host', start.host],
    })
    shutdown = application.shutdown
    if (stopping) await stop()
    await application.ctx.plugin(DesktopAuthentication, { readSecret: () => start.secret }).await()
    const registry = application.ctx.get('workspaceRegistry')
    if (registry !== undefined && registry.list().length === 0) {
      try {
        const defaultWorkspace = join(resolveDshHome(), 'workspace')
        await mkdir(defaultWorkspace, { recursive: true })
        await registry.create(defaultWorkspace, 'default-workspace')
      } catch (workspaceError) {
        console.warn('Default workspace initialization skipped:', workspaceError instanceof Error ? workspaceError.message : String(workspaceError))
      }
    }
    const origin = new URL(application.ctx.webServer.getOrigin())
    if (origin.protocol !== 'http:' || origin.hostname !== start.host || !origin.port) {
      throw new Error('Unexpected Core listener')
    }
    const [anonymous, owner] = await Promise.all([
      check(origin), check(origin, { cookie: `dsh-desktop-session=${start.secret}` }),
    ])
    if (anonymous !== 401 || owner !== 200) throw new Error(`Core readiness check failed (${anonymous}/${owner})`)
    if (!stopping) send({ type: 'ready', port: Number(origin.port) })
  } catch (error) {
    if (error instanceof Error) console.error(error.stack ?? error.message)
    send({ type: 'failed' })
    if (shutdown !== undefined) await shutdown.shutdown(1)
    input.close()
    process.stdin.pause()
    process.exit(1)
  }
}

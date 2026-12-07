/** The real profile must admit only its owner and exit on command or parent EOF. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const protocol = 'hoshiori-core/1'
const host = '127.10.20.30'
const secret = 'J'.repeat(43)
const cookie = `dsh-desktop-session=${secret}`
const entry = process.env.HOSHIORI_CORE_ENTRY ?? fileURLToPath(new URL('../core.mjs', import.meta.url))
const coreExe = process.env.HOSHIORI_CORE_EXE

async function fixture(t, message) {
  const home = await mkdtemp(join(tmpdir(), 'hoshiori-core-test-'))
  const child = spawn(coreExe ?? process.execPath, coreExe ? [] : [entry], {
    cwd: home,
    env: { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', NODE_OPTIONS: '', NODE_PATH: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', text => { errors += text })
  const lines = createInterface({ input: child.stdout })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
    assert.equal(join(tmpdir(), home.split(/[/\\]/u).at(-1)), home)
    await rm(home, { recursive: true, force: true })
  })
  const status = (async () => {
    for await (const line of lines) {
      if (line.startsWith(`${protocol} `)) return JSON.parse(line.slice(protocol.length + 1))
    }
    throw new Error(`Core gave no startup result. ${errors}`)
  })()
  child.stdin.write(`${JSON.stringify(message)}\n`)
  return { child, exited, status, home, getErrors: () => errors }
}

function statusCode(url, headers) {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers, signal: AbortSignal.timeout(5000) }, response => {
      response.resume()
      resolve(response.statusCode)
    })
    req.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve(response.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
}

for (const shutdown of ['message', 'eof']) {
  test(`Core rejects anonymous owner operations and exits on ${shutdown}`, { timeout: 55_000 }, async (t) => {
    const { child, exited, status, home, getErrors } = await fixture(t, { protocol, type: 'start', host, secret })
    const ready = await status
    assert.equal(ready.type, 'ready')
    assert.ok(!getErrors().includes('did not activate'), `Unexpected inactive plugins:\n${getErrors()}`)
    const root = `http://${host}:${ready.port}`
    const upgrade = {
      connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
    }
    assert.deepEqual(await Promise.all([
      statusCode(root), statusCode(root, { cookie }),
      statusCode(`${root}/api/remote.mux`, upgrade),
      statusCode(`${root}/api/remote.mux`, { ...upgrade, cookie, origin: 'http://localhost:3000' }),
      statusCode(`${root}/api/remote.mux`, { ...upgrade, cookie, origin: root }),
    ]), [401, 200, 401, 403, 101])
    assert.ok((await readdir(join(home, 'profiles'))).includes('web'))
    child.stdin.end(shutdown === 'message' ? `${JSON.stringify({ protocol, type: 'shutdown' })}\n` : undefined)
    assert.deepEqual(await exited, [0, null])
  })
}

test('Core refuses to boot outside the private loopback range', { timeout: 10_000 }, async (t) => {
  const { child, exited, status, home } = await fixture(t, { protocol, type: 'start', host: '0.0.0.0', secret })
  child.stdin.end()
  assert.deepEqual(await status, { type: 'failed' })
  assert.deepEqual(await exited, [1, null])
  assert.deepEqual(await readdir(home), [])
})

test('Core recognizes offline backup maintenance before opening stdin', { timeout: 10_000 }, async () => {
  const child = spawn(coreExe ?? process.execPath, [
    ...(coreExe ? [] : [entry]), '--profile-backup', 'restore', 'unused-home', 'unused-archive',
  ], {
    env: { ...process.env, HOSHIORI_BACKUP_PASSPHRASE: '', NODE_OPTIONS: '', NODE_PATH: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const errors = []
  child.stderr.setEncoding('utf8').on('data', part => errors.push(part))
  child.stdout.resume()
  assert.deepEqual(await once(child, 'close'), [1, null])
  assert.match(errors.join(''), /A backup passphrase is required/)
})

test('Core dispatches a Windows Job runner and keeps its target output on the runner carrier', {
  skip: process.platform !== 'win32',
  timeout: 30_000,
}, async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'hoshiori-runner-test-'))
  const args = [
    ...(coreExe ? [] : [entry]),
    '--', process.execPath, '-e',
    'process.stdout.write(process.env.HOSHIORI_RUNNER_TEST + ":" + String(process.env.DSH_SUBPROCESS_RUNNER))',
  ]
  const child = spawn(coreExe ?? process.execPath, args, {
    cwd: home,
    env: { ...process.env, DSH_HOME: home, DSH_SUBPROCESS_RUNNER: 'windows', NODE_OPTIONS: '', NODE_PATH: '' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc', 'pipe', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    await rm(home, { recursive: true, force: true })
  })
  const output = []
  const bootstrap = []
  const results = []
  child.stdio[5].setEncoding('utf8').on('data', value => output.push(value))
  child.stdout.setEncoding('utf8').on('data', value => bootstrap.push(value))
  child.stdio[4].end()
  child.stderr.resume()
  child.stdio[6].resume()
  child.on('message', value => results.push(value))
  const targetEnvironment = Object.fromEntries(Object.entries(process.env)
    .filter(([key, value]) => value !== undefined && key.toUpperCase() !== 'DSH_SUBPROCESS_RUNNER'))
  await new Promise((resolve, reject) => {
    child.send({ type: 'start', cwd: home, env: { ...targetEnvironment, HOSHIORI_RUNNER_TEST: 'managed' } },
      error => error ? reject(error) : resolve())
  })
  assert.deepEqual(await closed, [0, null], JSON.stringify({ results, bootstrap }))
  assert.deepEqual(results, [{ type: 'target-exit', exitCode: 0 }])
  assert.equal(output.join(''), 'managed:undefined')
  assert.deepEqual(bootstrap, [])
  assert.deepEqual(await readdir(home), [])
})

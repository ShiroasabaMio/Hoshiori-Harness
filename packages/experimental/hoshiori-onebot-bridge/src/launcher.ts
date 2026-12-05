/**
 * Cross-platform TCP port probe, process conflict detector, detached launcher,
 * and sanitized log reader for OneBot protocol clients.
 */

import { execFile, spawn } from 'node:child_process'
import { mkdir, open, readFile, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createConnection } from 'node:net'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { BridgeProfileConfig } from './store.ts'

const execFileAsync = promisify(execFile)

const BEARER_RE = /(Bearer\s+)[a-z0-9._~+/=-]{6,}/giu
const TOKEN_KV_RE = /((?:access[_-]?token|token|secret|password)\s*[:=]\s*["']?)([^\s"',;]{4,})/giu

/** Mask any accidental tokens or passwords in protocol client stdout/stderr logs. */
export function sanitizeBridgeLogLine(line: string): string {
  return line
    .replace(BEARER_RE, '$1***')
    .replace(TOKEN_KV_RE, '$1***')
}

/** Check whether a local TCP port is accepting connections. */
export function probeTcpPort(host: string, port: number, timeoutMs: number = 400): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

/**
 * Verify that a loopback WebUI endpoint actually responds with a valid HTTP
 * status line rather than an unrelated raw TCP service occupying the port.
 */
export function probeHttpEndpoint(url: string, timeoutMs: number = 800): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    try {
      const req = httpRequest(url, { method: 'GET', timeout: timeoutMs }, (res) => {
        res.resume()
        finish(typeof res.statusCode === 'number' && res.statusCode >= 100 && res.statusCode < 600)
      })
      req.on('timeout', () => {
        req.destroy()
        finish(false)
      })
      req.on('error', () => finish(false))
      req.end()
    } catch {
      finish(false)
    }
  })
}

/**
 * Detect whether any of the named processes are currently running.
 * Uses `tasklist` on Windows (no elevation required) and `pgrep` on POSIX.
 */
export async function detectRunningProcesses(names: readonly string[]): Promise<readonly string[]> {
  const normalized = [...new Set(names.map(n => n.trim().toLowerCase().replace(/\.exe$/iu, '')).filter(Boolean))]
  if (normalized.length === 0) return []

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
        timeout: 3000,
        windowsHide: true,
      })
      const running = new Set<string>()
      for (const rawLine of stdout.split(/\r?\n/u)) {
        const match = /^"([^"]+)"/u.exec(rawLine.trim())
        if (!match?.[1]) continue
        const procName = match[1].toLowerCase().replace(/\.exe$/iu, '')
        if (normalized.includes(procName)) running.add(match[1])
      }
      return [...running].sort()
    }
    const found: string[] = []
    for (const name of normalized) {
      try {
        await execFileAsync('pgrep', ['-ix', name], { timeout: 2000 })
        found.push(name)
      } catch {
        // Not running
      }
    }
    return found
  } catch {
    return []
  }
}

export interface DetachedLaunchOutcome {
  readonly pid: number | null
  readonly logFile: string
}

/** Quote a Windows command-line argument safely for WMI Win32_Process.Create. */
function quoteWindowsArg(arg: string): string {
  if (arg.length > 0 && !/[\s"]/u.test(arg)) return arg
  return `"${arg.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\+)$/gu, '$1$1')}"`
}

/**
 * On Windows, launch via WMI Win32_Process.Create so the protocol bridge lives
 * completely outside Hoshiori Core's Job Object and survives Core restarts/exits.
 */
async function spawnWindowsBreakaway(
  executable: string,
  args: readonly string[],
  cwd: string,
): Promise<number | null> {
  const commandLine = [executable, ...args].map(quoteWindowsArg).join(' ')
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    '$startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly',
    '$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{',
    '  CommandLine = $env:HOSHIORI_BRIDGE_CMD',
    '  CurrentDirectory = $env:HOSHIORI_BRIDGE_CWD',
    '  ProcessStartupInformation = $startup',
    '}',
    'Write-Output "$($res.ReturnValue):$($res.ProcessId)"',
  ].join('\n')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      timeout: 8_000,
      windowsHide: true,
      env: {
        ...process.env,
        HOSHIORI_BRIDGE_CMD: commandLine,
        HOSHIORI_BRIDGE_CWD: cwd,
      },
    },
  )
  const match = /^(\d+):(\d+)$/u.exec(stdout.trim())
  if (!match) throw new Error(`WMI 启动返回格式异常：${stdout.trim()}`)
  const returnCode = Number(match[1])
  const pid = Number(match[2])
  if (returnCode !== 0) {
    throw new Error(`WMI 启动协议端失败（ReturnValue=${returnCode}）`)
  }
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/**
 * Spawn the configured protocol client completely detached from the Hoshiori Core process
 * so it stays alive across Core restarts and never pops up a console window on Windows.
 */
export async function spawnDetachedBridge(
  config: BridgeProfileConfig,
  logsDir: string,
): Promise<DetachedLaunchOutcome> {
  const executable = config.executable.trim()
  if (executable.length === 0) {
    throw new Error('请先配置协议端的可执行文件路径。')
  }
  const execStat = await stat(executable).catch(() => null)
  if (!execStat || !execStat.isFile()) {
    throw new Error(`协议端可执行文件不存在或不是有效文件：${executable}`)
  }

  const cwd = config.workingDir.trim() || dirname(executable)
  const cwdStat = await stat(cwd).catch(() => null)
  if (!cwdStat || !cwdStat.isDirectory()) {
    throw new Error(`协议端工作目录不存在或不是有效目录：${cwd}`)
  }

  await mkdir(logsDir, { recursive: true })
  const day = new Date().toISOString().slice(0, 10).replace(/-/gu, '')
  const logFile = join(logsDir, `bridge-${day}.log`)
  const handle = await open(logFile, 'a')
  try {
    const header = `\n[${new Date().toISOString()}] [hoshiori-bridge] launching ${config.label}: ${executable}\n`
    await handle.write(header)
    if (process.platform === 'win32') {
      const pid = await spawnWindowsBreakaway(executable, config.args, cwd)
      await handle.write(`[${new Date().toISOString()}] [hoshiori-bridge] detached via WMI (pid=${pid ?? 'unknown'})\n`)
      return { pid, logFile }
    }
    const child = spawn(executable, [...config.args], {
      cwd,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', handle.fd, handle.fd],
    })
    await new Promise<void>((resolveSpawn, rejectSpawn) => {
      const onError = (err: Error): void => {
        child.off('spawn', onSpawn)
        rejectSpawn(err)
      }
      const onSpawn = (): void => {
        child.off('error', onError)
        resolveSpawn()
      }
      child.once('error', onError)
      child.once('spawn', onSpawn)
    })
    const pid = child.pid ?? null
    child.unref()
    return { pid, logFile }
  } finally {
    await handle.close()
  }
}

/** Read the last `limit` sanitized lines from the latest bridge log file. */
export async function readBridgeLogTail(logFile: string | null, limit: number = 60): Promise<readonly string[]> {
  if (!logFile) return []
  try {
    const raw = await readFile(logFile, 'utf8')
    const lines = raw
      .split(/\r?\n/u)
      .map(line => line.trimEnd())
      .filter(line => line.length > 0)
    const clamped = Math.max(1, Math.min(200, limit))
    return lines.slice(-clamped).map(sanitizeBridgeLogLine)
  } catch {
    return []
  }
}

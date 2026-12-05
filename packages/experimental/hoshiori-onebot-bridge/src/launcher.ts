/**
 * Cross-platform TCP port probe, process conflict detector, detached launcher,
 * and sanitized log reader for OneBot protocol clients.
 */

import { execFile, spawn } from 'node:child_process'
import { mkdir, open, readFile, stat } from 'node:fs/promises'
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

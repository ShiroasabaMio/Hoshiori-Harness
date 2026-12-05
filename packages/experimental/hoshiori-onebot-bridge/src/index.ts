/**
 * Standalone Hoshiori OneBot Protocol Bridge Cordis Service (`@deepseek-ai/dsh-hoshiori-onebot-bridge`).
 * Detects and launches swappable OneBot 11 protocol clients (SnowLuma, NapCat, Lagrange, or custom)
 * independently from `@deepseek-ai/dsh-hoshiori-onebot`.
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import { registerOneBotBridgeApi } from './api.ts'
import {
  detectRunningProcesses,
  probeHttpEndpoint,
  probeTcpPort,
  readBridgeLogTail,
  spawnDetachedBridge,
  type DetachedLaunchOutcome,
} from './launcher.ts'
import {
  BRIDGE_PRESETS,
  BridgeConfigStore,
  getPresetDefaults,
  type BridgeConfigPatch,
  type BridgePresetKind,
  type BridgePresetTemplate,
  type BridgeProfileConfig,
} from './store.ts'

export type {
  BridgeConfigPatch,
  BridgePresetKind,
  BridgePresetTemplate,
  BridgeProfileConfig,
} from './store.ts'
export { BRIDGE_PRESETS } from './store.ts'

export type BridgeRuntimeState = 'online' | 'conflict' | 'offline' | 'unconfigured'

export interface BridgeProbeResult {
  readonly state: BridgeRuntimeState
  readonly portListening: boolean
  readonly conflictProcesses: readonly string[]
  readonly checkedAt: number
}

export interface BridgeLastLaunch {
  readonly at: number
  readonly pid: number | null
  readonly logFile: string
}

export interface BridgeStatusSnapshot {
  readonly config: BridgeProfileConfig
  readonly presets: readonly BridgePresetTemplate[]
  readonly probe: BridgeProbeResult
  readonly lastLaunch: BridgeLastLaunch | null
  readonly recentLogs: readonly string[]
}

export interface BridgeLaunchResult {
  readonly outcome: 'launched' | 'already_running' | 'starting' | 'conflict'
  readonly message: string
  readonly status: BridgeStatusSnapshot
}

export interface HoshioriOneBotBridgeConfig {
  /** Directory storing `settings.json` and `logs/`. Defaults to `~/.hoshiori/onebot-bridge`. */
  readonly bridgeDir?: string
  /** Optional custom port probe for testing. */
  readonly probePort?: (host: string, port: number) => Promise<boolean>
  /** Optional custom HTTP identity probe for testing. */
  readonly probeHttp?: (url: string) => Promise<boolean>
  /** Optional custom process conflict detector for testing. */
  readonly detectProcesses?: (names: readonly string[]) => Promise<readonly string[]>
  /** Optional custom detached spawner for testing. */
  readonly spawnClient?: (config: BridgeProfileConfig, logsDir: string) => Promise<DetachedLaunchOutcome>
  /** Max milliseconds to wait for port readiness after launching (default 8000). */
  readonly launchWaitMs?: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hoshioriOneBotBridge: HoshioriOneBotBridgeService
  }
}

export default class HoshioriOneBotBridgeService extends Service {
  static inject: string[] = []

  private readonly store: BridgeConfigStore
  private readonly probePortFn: (host: string, port: number) => Promise<boolean>
  private readonly probeHttpFn: ((url: string) => Promise<boolean>) | undefined
  private readonly detectProcessesFn: (names: readonly string[]) => Promise<readonly string[]>
  private readonly spawnClientFn: (config: BridgeProfileConfig, logsDir: string) => Promise<DetachedLaunchOutcome>
  private readonly launchWaitMs: number
  private lastLaunch: BridgeLastLaunch | null = null

  constructor(ctx: Context, config: HoshioriOneBotBridgeConfig = {}) {
    super(ctx, 'hoshioriOneBotBridge')
    const profileCtx = (ctx as unknown as { get?: (name: string) => unknown }).get?.('profileContext') as { home?: string } | undefined
    const baseHome = profileCtx?.home || process.env.DSH_HOME || join(homedir(), '.hoshiori')
    const rootDir = config.bridgeDir?.trim() || join(baseHome, 'onebot-bridge')
    this.store = new BridgeConfigStore(rootDir)
    this.probePortFn = config.probePort ?? probeTcpPort
    this.probeHttpFn = config.probeHttp ?? (config.probePort === undefined ? probeHttpEndpoint : undefined)
    this.detectProcessesFn = config.detectProcesses ?? detectRunningProcesses
    this.spawnClientFn = config.spawnClient ?? spawnDetachedBridge
    this.launchWaitMs = config.launchWaitMs ?? 8000
  }

  protected async [Service.init](): Promise<void> {
    const loaded = await this.store.load()
    this.ctx.inject(['connection'], (scoped) => {
      registerOneBotBridgeApi(scoped, scoped.connection, this)
    })
    if (loaded.autoStartWithCore && loaded.executable.trim().length > 0) {
      void this.launch().catch((error: unknown) => {
        this.ctx.logger.warn('OneBot bridge auto-start skipped: %s', String(error))
      })
    }
  }

  async probeNow(): Promise<BridgeProbeResult> {
    const config = this.store.getConfig()
    const portListening = await this.probePortFn(config.probeHost, config.probePort)
    if (portListening) {
      const webUiUrl = config.webUiUrl.trim()
      if (webUiUrl.length > 0 && this.probeHttpFn !== undefined) {
        const httpOk = await this.probeHttpFn(webUiUrl)
        if (!httpOk) {
          return Object.freeze({
            state: 'conflict',
            portListening: true,
            conflictProcesses: Object.freeze([`端口 ${config.probePort} 已被非协议端服务占用`]),
            checkedAt: Date.now(),
          })
        }
      }
      return Object.freeze({
        state: 'online',
        portListening: true,
        conflictProcesses: Object.freeze([]),
        checkedAt: Date.now(),
      })
    }
    if (config.executable.trim().length === 0) {
      return Object.freeze({
        state: 'unconfigured',
        portListening: false,
        conflictProcesses: Object.freeze([]),
        checkedAt: Date.now(),
      })
    }
    const conflictProcesses = config.checkProcessConflict
      ? await this.detectProcessesFn(config.conflictProcessNames)
      : []
    return Object.freeze({
      state: conflictProcesses.length > 0 ? 'conflict' : 'offline',
      portListening: false,
      conflictProcesses: Object.freeze([...conflictProcesses]),
      checkedAt: Date.now(),
    })
  }

  async getStatus(): Promise<BridgeStatusSnapshot> {
    const probe = await this.probeNow()
    const recentLogs = await readBridgeLogTail(this.lastLaunch?.logFile ?? null, 40)
    return Object.freeze({
      config: this.store.getConfig(),
      presets: BRIDGE_PRESETS,
      probe,
      lastLaunch: this.lastLaunch,
      recentLogs,
    })
  }

  async updateConfig(patch: BridgeConfigPatch): Promise<BridgeStatusSnapshot> {
    await this.store.save(patch)
    return this.getStatus()
  }

  async applyPreset(preset: BridgePresetKind): Promise<BridgeStatusSnapshot> {
    const defaults = getPresetDefaults(preset)
    await this.store.save(defaults)
    return this.getStatus()
  }

  async getLogs(limit: number = 60): Promise<readonly string[]> {
    return readBridgeLogTail(this.lastLaunch?.logFile ?? null, limit)
  }

  async launch(options: { readonly force?: boolean | undefined } = {}): Promise<BridgeLaunchResult> {
    const config = this.store.getConfig()
    const before = await this.probeNow()
    if (before.portListening) {
      return Object.freeze({
        outcome: 'already_running',
        message: `${config.label} 已在 ${config.probeHost}:${config.probePort} 运行中。`,
        status: await this.getStatus(),
      })
    }
    if (config.executable.trim().length === 0) {
      throw new Error(`请先填写 ${config.label} 的启动程序路径。`)
    }
    if (!options.force && before.conflictProcesses.length > 0) {
      return Object.freeze({
        outcome: 'conflict',
        message: `检测到 ${before.conflictProcesses.join(', ')} 正在运行，请先正常退出 QQ 后再拉起 ${config.label}。`,
        status: await this.getStatus(),
      })
    }

    const spawned = await this.spawnClientFn(config, this.store.logsDir)
    this.lastLaunch = Object.freeze({
      at: Date.now(),
      pid: spawned.pid,
      logFile: spawned.logFile,
    })
    this.ctx.logger.info('Launched OneBot bridge %s (pid=%s)', config.label, String(spawned.pid ?? 'unknown'))

    const deadline = Date.now() + Math.max(0, this.launchWaitMs)
    let ready = false
    while (Date.now() < deadline) {
      if (await this.probePortFn(config.probeHost, config.probePort)) {
        ready = true
        break
      }
      await new Promise<void>(resolve => setTimeout(resolve, 400))
    }

    const status = await this.getStatus()
    return Object.freeze({
      outcome: ready ? 'launched' : 'starting',
      message: ready
        ? `${config.label} 已启动并监听 ${config.probeHost}:${config.probePort}。`
        : `${config.label} 启动请求已发出，正在初始化（可稍后刷新状态或查看启动日志）。`,
      status,
    })
  }
}

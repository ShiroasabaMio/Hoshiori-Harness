/**
 * Persistent configuration store and swappable presets for OneBot protocol clients
 * (SnowLuma, NapCat, Lagrange, or custom executable).
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'

export const bridgePresetSchema = z.enum(['snowluma', 'napcat', 'lagrange', 'custom'])
export type BridgePresetKind = z.infer<typeof bridgePresetSchema>

const loopbackHostSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    host => host === '127.0.0.1' || host === 'localhost' || host === '::1',
    'Probe host must be loopback (127.0.0.1, localhost, or ::1).',
  )

const webUiUrlSchema = z
  .string()
  .trim()
  .max(256)
  .refine((val) => {
    if (val === '') return true
    try {
      const parsed = new URL(val)
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1')
    } catch {
      return false
    }
  }, 'WebUI URL must be empty or a valid http(s) loopback URL.')

export const bridgeConfigSchema = z.strictObject({
  preset: bridgePresetSchema,
  label: z.string().trim().min(1).max(64),
  executable: z.string().trim().max(512),
  args: z.array(z.string().max(256)).max(24).readonly(),
  workingDir: z.string().trim().max(512),
  probeHost: loopbackHostSchema,
  probePort: z.number().int().min(1).max(65535),
  webUiUrl: webUiUrlSchema,
  checkProcessConflict: z.boolean(),
  conflictProcessNames: z.array(z.string().trim().min(1).max(64)).max(12).readonly(),
  autoStartWithCore: z.boolean(),
})

export const bridgeConfigPatchSchema = bridgeConfigSchema.partial()

export type BridgeProfileConfig = z.infer<typeof bridgeConfigSchema>
export type BridgeConfigPatch = z.infer<typeof bridgeConfigPatchSchema>

export interface BridgePresetTemplate {
  readonly id: BridgePresetKind
  readonly label: string
  readonly description: string
  readonly defaults: BridgeProfileConfig
}

export const BRIDGE_PRESETS: readonly BridgePresetTemplate[] = Object.freeze([
  Object.freeze({
    id: 'snowluma',
    label: 'SnowLuma',
    description: 'Node.js 协议端（默认运行 node.exe index.mjs，管理页端口 18199，启动前检测 QQ 占用）',
    defaults: Object.freeze({
      preset: 'snowluma',
      label: 'SnowLuma',
      executable: '',
      args: Object.freeze(['index.mjs']),
      workingDir: '',
      probeHost: '127.0.0.1',
      probePort: 18199,
      webUiUrl: 'http://127.0.0.1:18199/',
      checkProcessConflict: true,
      conflictProcessNames: Object.freeze(['QQ', 'QQNT']),
      autoStartWithCore: false,
    }),
  }),
  Object.freeze({
    id: 'napcat',
    label: 'NapCat',
    description: 'NapCatQQ 协议端（默认管理页端口 6099，启动前检测 QQ 占用）',
    defaults: Object.freeze({
      preset: 'napcat',
      label: 'NapCat',
      executable: '',
      args: Object.freeze([]),
      workingDir: '',
      probeHost: '127.0.0.1',
      probePort: 6099,
      webUiUrl: 'http://127.0.0.1:6099/webui/',
      checkProcessConflict: true,
      conflictProcessNames: Object.freeze(['QQ', 'QQNT']),
      autoStartWithCore: false,
    }),
  }),
  Object.freeze({
    id: 'lagrange',
    label: 'Lagrange.OneBot',
    description: '独立无头协议端（不依赖本机 QQ 客户端，无需检测 QQ 冲突）',
    defaults: Object.freeze({
      preset: 'lagrange',
      label: 'Lagrange.OneBot',
      executable: '',
      args: Object.freeze([]),
      workingDir: '',
      probeHost: '127.0.0.1',
      probePort: 8081,
      webUiUrl: '',
      checkProcessConflict: false,
      conflictProcessNames: Object.freeze([]),
      autoStartWithCore: false,
    }),
  }),
  Object.freeze({
    id: 'custom',
    label: '自定义协议端',
    description: '任意兼容 OneBot 11 反向 WebSocket 的本地协议端程序',
    defaults: Object.freeze({
      preset: 'custom',
      label: '自定义协议端',
      executable: '',
      args: Object.freeze([]),
      workingDir: '',
      probeHost: '127.0.0.1',
      probePort: 5700,
      webUiUrl: '',
      checkProcessConflict: false,
      conflictProcessNames: Object.freeze([]),
      autoStartWithCore: false,
    }),
  }),
])

const DEFAULT_SNOWLUMA_CONFIG: BridgeProfileConfig = Object.freeze({
  preset: 'snowluma',
  label: 'SnowLuma',
  executable: '',
  args: Object.freeze(['index.mjs']),
  workingDir: '',
  probeHost: '127.0.0.1',
  probePort: 18199,
  webUiUrl: 'http://127.0.0.1:18199/',
  checkProcessConflict: true,
  conflictProcessNames: Object.freeze(['QQ', 'QQNT']),
  autoStartWithCore: false,
})

export function getPresetDefaults(preset: BridgePresetKind): BridgeProfileConfig {
  const found = BRIDGE_PRESETS.find(item => item.id === preset)
  return found ? found.defaults : DEFAULT_SNOWLUMA_CONFIG
}

export class BridgeConfigStore {
  readonly settingsPath: string
  readonly logsDir: string
  private current: BridgeProfileConfig = getPresetDefaults('snowluma')

  constructor(readonly rootDir: string) {
    this.settingsPath = join(rootDir, 'settings.json')
    this.logsDir = join(rootDir, 'logs')
  }

  getConfig(): BridgeProfileConfig {
    return this.current
  }

  async load(): Promise<BridgeProfileConfig> {
    try {
      const raw = await readFile(this.settingsPath, 'utf8')
      const parsed = bridgeConfigSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        this.current = Object.freeze({
          ...parsed.data,
          args: Object.freeze([...parsed.data.args]),
          conflictProcessNames: Object.freeze([...parsed.data.conflictProcessNames]),
        })
      }
    } catch {
      // First run or unreadable file: keep default preset.
    }
    return this.current
  }

  async save(patch: BridgeConfigPatch): Promise<BridgeProfileConfig> {
    const merged = bridgeConfigSchema.parse({
      ...this.current,
      ...patch,
    })
    this.current = Object.freeze({
      ...merged,
      args: Object.freeze([...merged.args]),
      conflictProcessNames: Object.freeze([...merged.conflictProcessNames]),
    })
    await mkdir(dirname(this.settingsPath), { recursive: true })
    await writeFile(this.settingsPath, `${JSON.stringify(this.current, null, 2)}\n`, 'utf8')
    return this.current
  }
}

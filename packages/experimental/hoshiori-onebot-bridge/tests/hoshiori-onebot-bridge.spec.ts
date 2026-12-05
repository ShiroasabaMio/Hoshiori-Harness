import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import HoshioriOneBotBridgeService from '../src/index.ts'
import { sanitizeBridgeLogLine } from '../src/launcher.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'hoshiori-onebot-bridge-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('HoshioriOneBotBridgeService', () => {
  it('reports unconfigured -> conflict -> launched lifecycle cleanly', async () => {
    const bridgeDir = await tempDir()
    const logPath = join(bridgeDir, 'demo.log')
    await writeFile(logPath, 'Booting SnowLuma\nAuthorization: Bearer supersecret123456\n', 'utf8')

    let listening = false
    let runningProcesses: string[] = ['QQ.exe']
    const spawnClient = vi.fn(async () => {
      listening = true
      return { pid: 43210, logFile: logPath }
    })

    const ctx = new Context()
    await ctx.plugin(HoshioriOneBotBridgeService, {
      bridgeDir,
      probePort: async () => listening,
      detectProcesses: async () => runningProcesses,
      spawnClient,
      launchWaitMs: 500,
    })

    try {
      const bridge = ctx.get('hoshioriOneBotBridge')
      expect(bridge).toBeDefined()
      if (!bridge) throw new Error('bridge not registered')

      const initial = await bridge.getStatus()
      expect(initial.probe.state).toBe('unconfigured')
      expect(initial.config.preset).toBe('snowluma')

      const configured = await bridge.updateConfig({
        executable: 'C:\\SnowLuma\\node.exe',
        args: ['index.mjs'],
        workingDir: 'C:\\SnowLuma',
        probePort: 18199,
      })
      expect(configured.probe.state).toBe('conflict')
      expect(configured.probe.conflictProcesses).toEqual(['QQ.exe'])

      const blocked = await bridge.launch()
      expect(blocked.outcome).toBe('conflict')
      expect(spawnClient).not.toHaveBeenCalled()

      runningProcesses = []
      const launched = await bridge.launch()
      expect(launched.outcome).toBe('launched')
      expect(launched.status.probe.state).toBe('online')
      expect(launched.status.lastLaunch?.pid).toBe(43210)
      expect(spawnClient).toHaveBeenCalledTimes(1)

      const logs = await bridge.getLogs(10)
      expect(logs.join('\n')).toContain('Bearer ***')
      expect(logs.join('\n')).not.toContain('supersecret123456')

      const repeat = await bridge.launch()
      expect(repeat.outcome).toBe('already_running')
      expect(spawnClient).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('switches swappable presets cleanly and rejects non-loopback probe hosts', async () => {
    const bridgeDir = await tempDir()
    const ctx = new Context()
    await ctx.plugin(HoshioriOneBotBridgeService, {
      bridgeDir,
      probePort: async () => false,
      detectProcesses: async () => [],
    })

    try {
      const bridge = ctx.get('hoshioriOneBotBridge')
      if (!bridge) throw new Error('bridge not registered')
      const lagrange = await bridge.applyPreset('lagrange')
      expect(lagrange.config.preset).toBe('lagrange')
      expect(lagrange.config.checkProcessConflict).toBe(false)
      expect(lagrange.config.probePort).toBe(8081)

      await expect(bridge.updateConfig({ probeHost: '192.168.1.10' as '127.0.0.1' })).rejects.toThrow()
      await expect(bridge.updateConfig({ webUiUrl: 'https://example.com' })).rejects.toThrow()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('sanitizes tokens in bridge logs', () => {
    expect(sanitizeBridgeLogLine('accessToken=my_secret_token_99')).toBe('accessToken=***')
    expect(sanitizeBridgeLogLine('Authorization: Bearer abcdef123456')).toBe('Authorization: Bearer ***')
  })

  it('C07: reports conflict when probePort is occupied by a non-HTTP service', async () => {
    const bridgeDir = await tempDir()
    const ctx = new Context()
    await ctx.plugin(HoshioriOneBotBridgeService, {
      bridgeDir,
      probePort: async () => true,
      probeHttp: async () => false,
      detectProcesses: async () => [],
    })
    try {
      const bridge = ctx.get('hoshioriOneBotBridge')
      if (!bridge) throw new Error('bridge not registered')
      const status = await bridge.getStatus()
      expect(status.probe.state).toBe('conflict')
      expect(status.probe.conflictProcesses[0]).toContain('占用')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

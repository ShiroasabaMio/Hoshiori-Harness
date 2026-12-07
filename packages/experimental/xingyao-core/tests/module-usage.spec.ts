import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createModuleUsage } from '../src/module-usage.ts'

it('adds built package bytes to profile data and refreshes the shared result after 30 seconds', async () => {
  const home = await mkdtemp(join(tmpdir(), 'xingyao-usage-'))
  try {
    const dir = join(home, 'profiles', 'test')
    const bundle = join(dir, 'node_modules', '@deepseek-ai', 'dsh-hoshiori-app')
    const plugin = join(bundle, 'node_modules', '@deepseek-ai', 'dsh-hoshiori-memes')
    const memes = join(home, 'memes', 'example')
    await mkdir(join(plugin, 'lib'), { recursive: true })
    await mkdir(memes, { recursive: true })
    await writeFile(join(bundle, 'package.json'), '{}')
    await writeFile(join(plugin, 'package.json'), '{}')
    await writeFile(join(plugin, 'lib', 'index.js'), Buffer.alloc(8))
    const image = join(memes, 'image.png')
    await writeFile(image, Buffer.alloc(100))
    vi.useFakeTimers({ toFake: ['Date'] })
    const usage = createModuleUsage({ home, dir, installAnchor: join(dir, 'package.json') })
    const first = usage()
    expect(usage()).toBe(first)
    expect((await first).memes).toEqual({ bytes: 110, complete: true })
    await writeFile(image, Buffer.alloc(200))
    vi.setSystemTime(Date.now() + 29_999)
    expect(usage()).toBe(first)
    vi.setSystemTime(Date.now() + 1)
    expect((await usage()).memes).toEqual({ bytes: 210, complete: true })
  } finally {
    vi.useRealTimers()
    await rm(home, { recursive: true, force: true })
  }
})

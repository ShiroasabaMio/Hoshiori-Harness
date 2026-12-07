import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import HoshioriVideoService, {
  DEFAULT_VIDEO_MODEL,
  DEFAULT_VIDEO_PROVIDER,
  VideoError,
  extractContactSheet,
  probeFfmpegAvailability,
  probeVideo,
  type AuxiliaryLlmStream,
} from '../src/index.ts'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'hoshiori-video-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

function fakeAttachmentRef(): ImageAttachmentRef {
  return {
    attachmentId: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' as ImageAttachmentRef['attachmentId'],
    mediaType: 'image/jpeg',
    bytes: 128,
    width: 960,
    height: 540,
    name: 'clip.mp4.grid.jpg',
  }
}

describe('HoshioriVideoService', () => {
  it('defaults to commandcode / deepseek/deepseek-v4.1-flash and persists config updates', async () => {
    const dir = await makeTempDir()
    const ctx = new Context()
    await ctx.plugin(HoshioriVideoService, {
      storageDir: dir,
      probeFfmpegImpl: async () => ({
        available: true,
        ffmpegVersion: 'ffmpeg version 7.1',
        ffprobeVersion: 'ffprobe version 7.1',
        error: null,
      }),
    })
    try {
      const service = ctx.get('hoshioriVideo')
      expect(service).toBeDefined()
      if (!service) throw new Error('service missing')

      const status = await service.getStatus()
      expect(status.available).toBe(true)
      expect(status.config.provider).toBe(DEFAULT_VIDEO_PROVIDER)
      expect(status.config.model).toBe(DEFAULT_VIDEO_MODEL)

      const updated = await service.updateConfig({
        gridColumns: 2,
        gridRows: 2,
        maxDurationSec: 120,
      })
      expect(updated.config.gridColumns).toBe(2)
      expect(updated.config.gridRows).toBe(2)
      expect(updated.config.maxDurationSec).toBe(120)
      expect(updated.config.provider).toBe('commandcode')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('analyzes local video via dedicated auxiliary model and caches by sha256', async () => {
    const dir = await makeTempDir()
    const videoPath = join(dir, 'funny-cat.mp4')
    await writeFile(videoPath, Buffer.from('fake-mp4-video-payload'))

    const llmCalls: GenerateOptions[] = []
    const fakeLlm: AuxiliaryLlmStream = {
      async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        llmCalls.push(options)
        yield { type: 'text-delta', index: 0, text: '一只橘猫试图跳上桌子结果滑倒了，画面非常搞笑。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }

    const extractSpy = vi.fn(async () => ({
      jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      columns: 3,
      rows: 3,
      frameCount: 9,
      intervalSec: 1.5,
    }))

    const ctx = new Context()
    const saveImagesSpy = vi.fn(async () => [fakeAttachmentRef()])
    ctx.provide('attachments', { saveImages: saveImagesSpy } as never)

    await ctx.plugin(HoshioriVideoService, {
      storageDir: dir,
      llmOverride: fakeLlm,
      probeFfmpegImpl: async () => ({
        available: true,
        ffmpegVersion: 'ffmpeg 7.1',
        ffprobeVersion: 'ffprobe 7.1',
        error: null,
      }),
      probeVideoImpl: async () => ({
        durationSec: 13.5,
        width: 1280,
        height: 720,
        hasAudio: true,
        bytes: 22,
        codec: 'h264',
      }),
      extractSheetImpl: extractSpy,
    })
    try {
      const service = ctx.get('hoshioriVideo')
      if (!service) throw new Error('service missing')

      const first = await service.analyzeLocalFile(videoPath, { question: '猫怎么了' })
      expect(first.cached).toBe(false)
      expect(first.analyzerModel).toBe('commandcode/deepseek/deepseek-v4.1-flash')
      expect(first.framesExtracted).toBe(9)
      expect(first.notes).toContain('橘猫')
      expect(llmCalls).toHaveLength(1)
      expect(llmCalls[0]?.provider).toBe('commandcode')
      expect(llmCalls[0]?.model).toBe('deepseek/deepseek-v4.1-flash')
      expect(saveImagesSpy).toHaveBeenCalledTimes(1)

      const second = await service.analyzeLocalFile(videoPath, { question: '猫怎么了' })
      expect(second.cached).toBe(true)
      expect(second.notes).toBe(first.notes)
      expect(llmCalls).toHaveLength(1)
      expect(extractSpy).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('rejects videos exceeding maxDurationSec with VIDEO_TOO_LONG', async () => {
    const dir = await makeTempDir()
    const videoPath = join(dir, 'long.mp4')
    await writeFile(videoPath, Buffer.from('fake-long-video'))

    const ctx = new Context()
    await ctx.plugin(HoshioriVideoService, {
      storageDir: dir,
      probeVideoImpl: async () => ({
        durationSec: 600,
        width: 1920,
        height: 1080,
        hasAudio: true,
        bytes: 15,
        codec: 'h264',
      }),
    })
    try {
      const service = ctx.get('hoshioriVideo')
      if (!service) throw new Error('service missing')
      await expect(service.analyzeLocalFile(videoPath)).rejects.toMatchObject({
        name: 'VideoError',
        code: 'VIDEO_TOO_LONG',
      } satisfies Partial<VideoError>)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('probes and extracts a real JPEG contact sheet when ffmpeg is installed', async () => {
    const avail = await probeFfmpegAvailability()
    if (!avail.available) return

    const dir = await makeTempDir()
    const sampleMp4 = join(dir, 'sample.mp4')
    const gen = spawnSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=10',
      '-pix_fmt', 'yuv420p', sampleMp4,
    ])
    expect(gen.status).toBe(0)

    const meta = await probeVideo(sampleMp4)
    expect(meta.durationSec).toBeGreaterThanOrEqual(2.5)
    expect(meta.width).toBe(320)
    expect(meta.height).toBe(180)
    expect(meta.hasAudio).toBe(false)

    const sheet = await extractContactSheet(sampleMp4, meta, { columns: 2, rows: 2, tileWidth: 240 })
    expect(sheet.frameCount).toBe(4)
    expect(sheet.jpegBytes[0]).toBe(0xff)
    expect(sheet.jpegBytes[1]).toBe(0xd8)
    expect(sheet.jpegBytes.byteLength).toBeGreaterThan(500)
  })

  it('includes optional STT audio transcript in auxiliary model prompt when available', async () => {
    const dir = await makeTempDir()
    const videoPath = join(dir, 'talking.mp4')
    await writeFile(videoPath, Buffer.from('fake-video-with-audio'))

    const seenPrompts: string[] = []
    const fakeLlm: AuxiliaryLlmStream = {
      async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const userText = options.messages[0]?.content
          .flatMap(block => block.type === 'text' ? [block.text] : [])
          .join('\n') ?? ''
        seenPrompts.push(userText)
        yield { type: 'text-delta', index: 0, text: '画面中猫猫在说话，台词提到了晚饭吃什么。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }

    const ctx = new Context()
    ctx.provide('attachments', { saveImages: vi.fn(async () => [fakeAttachmentRef()]) } as never)

    await ctx.plugin(HoshioriVideoService, {
      storageDir: dir,
      llmOverride: fakeLlm,
      speechOverride: {
        resolve: ({ audio }) => ({ audio }),
        transcribe: async () => ({ text: '今晚吃火锅还是烧烤？' }),
      },
      probeVideoImpl: async () => ({
        durationSec: 8,
        width: 720,
        height: 1280,
        hasAudio: true,
        bytes: 21,
        codec: 'h264',
      }),
      extractSheetImpl: async () => ({
        jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        columns: 3,
        rows: 3,
        frameCount: 9,
        intervalSec: 0.9,
      }),
      extractAudioImpl: async () => new Uint8Array(64),
    })
    try {
      const service = ctx.get('hoshioriVideo')
      if (!service) throw new Error('service missing')
      const result = await service.analyzeLocalFile(videoPath)
      expect(result.audioTranscribed).toBe(true)
      expect(seenPrompts[0]).toContain('今晚吃火锅还是烧烤？')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

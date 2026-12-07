/**
 * Standalone Hoshiori Meme & Sticker Pack Cordis Service (`@deepseek-ai/dsh-hoshiori-memes`).
 * Fully compatible with AstrBot `meme_manager` pack directory layout (`packs/<id>/manifest.json` + `memes/<category>/`).
 */

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { registerMemesApi } from './api.ts'
import {
  MemePackStore,
  type MemeCategorySummary,
  type MemeImageItem,
  type MemePackInfo,
  type MemeSettings,
  type MemeSettingsPatch,
} from './pack-store.ts'

export type {
  MemeCategorySummary,
  MemeImageItem,
  MemePackInfo,
  MemeSettings,
  MemeSettingsPatch,
} from './pack-store.ts'

export interface HoshioriMemesConfig {
  /** Directory storing `packs/`, `registry.json`, and `settings.json`. Defaults to `~/.hoshiori/memes`. */
  readonly memesDir?: string
}

export interface PickedMeme {
  readonly packId: string
  readonly category: string
  readonly fileName: string
  readonly mimeType: string
  readonly dataUri: string
}

export interface MemeExtractResult {
  readonly cleanText: string
  readonly meme?: PickedMeme
}

export interface MemeOverview {
  readonly memesDir: string
  readonly settings: MemeSettings
  readonly packs: readonly MemePackInfo[]
  readonly totalImages: number
  readonly enabledImages: number
  readonly categories: readonly MemeCategorySummary[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hoshioriMemes: HoshioriMemesService
  }
}

const MEME_TAG_RE = /\[(?:meme|表情)\s*[:：]\s*([^\]\r\n]{1,32})\]/giu

export default class HoshioriMemesService extends Service {
  static inject: string[] = []

  private readonly store: MemePackStore
  private readonly lastSentByChat = new Map<string, number>()
  private readonly recentFiles: string[] = []

  constructor(ctx: Context, config: HoshioriMemesConfig = {}) {
    super(ctx, 'hoshioriMemes')
    const profileCtx = (ctx as unknown as { get?: (name: string) => unknown }).get?.('profileContext') as { home?: string } | undefined
    const baseHome = profileCtx?.home || process.env.DSH_HOME || join(homedir(), '.hoshiori')
    const rootDir = config.memesDir?.trim() || join(baseHome, 'memes')
    this.store = new MemePackStore(rootDir)
  }

  protected async [Service.init](): Promise<void> {
    await this.store.reload()
    const overview = this.getOverview()
    this.ctx.logger.info(
      'Hoshiori Memes loaded %d pack(s), %d enabled sticker(s) from %s.',
      overview.packs.length,
      overview.enabledImages,
      overview.memesDir,
    )

    this.ctx.inject(['systemPrompt'], (scoped) => {
      scoped.systemPrompt.section({
        name: 'hoshiori:memes',
        order: 70,
        interpolate: false,
        text: assembleCtx => this.renderPromptSection(assembleCtx?.session?.id),
      })
    })
    this.ctx.inject(['connection'], (scoped) => {
      registerMemesApi(scoped, scoped.connection, this)
    })
  }

  private renderPromptSection(sessionId?: string): string {
    const settings = this.store.getSettings()
    if (!settings.enabled || !settings.promptInjectionEnabled) return ''
    if (sessionId !== undefined) {
      const im = (this.ctx as unknown as {
        get?: (name: string) => { sessions?: { get?: (id: string) => unknown } } | undefined
      }).get?.('im')
      if (im?.sessions?.get !== undefined && im.sessions.get(sessionId) === undefined) {
        // Desktop sessions do not render [meme:...] stickers — keep desktop prompts clean.
        return ''
      }
    }
    // Only inject strictly validated category IDs (including Unicode names); never inject pack descriptions.
    const safeCategoryIds = this.store.enabledCategories()
      .map(c => c.id.trim())
      .filter(id => /^[\p{L}\p{N}_-]{1,32}$/u.test(id))
      .slice(0, 20)
    if (safeCategoryIds.length === 0) return ''
    return [
      '【表情包配图（可选）】',
      '当情绪、吐槽或日常互动适合配一张表情包时，可以在整条回复最后附带最多一个标签 `[meme:类别]`。',
      `可用类别标识：${safeCategoryIds.join(', ')}。`,
      '注意：不要每句话都发，严肃技术排查时不发，标签必须严格使用上述类别标识。',
    ].join('\n')
  }

  getOverview(): MemeOverview {
    const packs = this.store.listPacks()
    let totalImages = 0
    let enabledImages = 0
    for (const pack of packs) {
      totalImages += pack.imageCount
      if (pack.enabled) enabledImages += pack.imageCount
    }
    return Object.freeze({
      memesDir: this.store.rootDir,
      settings: this.store.getSettings(),
      packs,
      totalImages,
      enabledImages,
      categories: this.store.enabledCategories(),
    })
  }

  async reload(): Promise<void> {
    await this.store.reload()
  }

  async updateSettings(patch: MemeSettingsPatch): Promise<MemeSettings> {
    return this.store.updateSettings(patch)
  }

  async setPackEnabled(packId: string, enabled: boolean): Promise<readonly MemePackInfo[]> {
    return this.store.setPackEnabled(packId, enabled)
  }

  listPackItems(packId: string, category?: string, limit: number = 80): readonly MemeImageItem[] {
    return this.store.listPackImages(packId, category, limit)
  }

  resolveAsset(packId: string, relPath: string): Promise<{ absPath: string; mimeType: string } | undefined> {
    return this.store.resolveAssetPath(packId, relPath)
  }

  /**
   * Strip `[meme:<category>]` tags from an outbound reply and optionally pick a
   * matching sticker image subject to enable flags, cooldown, and probability gates.
   */
  async extractAndPickMeme(
    rawText: string,
    context: { readonly chatKey: string; readonly isGroup: boolean; readonly now?: number; readonly random?: () => number },
  ): Promise<MemeExtractResult> {
    const requestedCategories: string[] = []
    const cleanText = rawText
      .replace(MEME_TAG_RE, (_full, cat: string) => {
        const trimmed = cat.trim()
        if (trimmed.length > 0) requestedCategories.push(trimmed)
        return ''
      })
      .replace(/\n{3,}/gu, '\n\n')
      .trim()

    const settings = this.store.getSettings()
    if (!settings.enabled || requestedCategories.length === 0) return { cleanText }
    if (context.isGroup && !settings.allowInGroup) return { cleanText }
    if (!context.isGroup && !settings.allowInPrivate) return { cleanText }

    const now = context.now ?? Date.now()
    const lastAt = this.lastSentByChat.get(context.chatKey) ?? 0
    if (settings.cooldownSec > 0 && now - lastAt < settings.cooldownSec * 1000) {
      return { cleanText }
    }

    const roll = (context.random ?? Math.random)()
    if (settings.sendProbability <= 0 || roll > settings.sendProbability) return { cleanText }

    const targetCategory = requestedCategories[0]
    if (targetCategory === undefined) return { cleanText }
    const candidates = this.store.findImagesForCategory(targetCategory)
    if (candidates.length === 0) return { cleanText }

    const fresh = candidates.filter(item => !this.recentFiles.includes(item.absPath))
    const pool = fresh.length > 0 ? fresh : candidates
    const chosen = pool[Math.floor((context.random ?? Math.random)() * pool.length)] ?? pool[0]
    if (chosen === undefined) return { cleanText }

    try {
      const buf = await readFile(chosen.absPath)
      const dataUri = `data:${chosen.mimeType};base64,${buf.toString('base64')}`
      this.lastSentByChat.set(context.chatKey, now)
      this.recentFiles.push(chosen.absPath)
      if (this.recentFiles.length > 10) this.recentFiles.shift()
      this.ctx.logger.info('Picked meme [%s/%s] (%s) for %s', chosen.packId, chosen.category, chosen.fileName, context.chatKey)
      return {
        cleanText,
        meme: Object.freeze({
          packId: chosen.packId,
          category: chosen.category,
          fileName: chosen.fileName,
          mimeType: chosen.mimeType,
          dataUri,
        }),
      }
    } catch (error) {
      this.ctx.logger.warn('Failed to read meme file %s: %s', chosen.absPath, String(error))
      return { cleanText }
    }
  }
}

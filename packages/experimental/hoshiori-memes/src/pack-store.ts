/**
 * Disk-backed meme pack scanner & registry compatible with AstrBot `meme_manager` packs:
 *   <memesDir>/registry.json
 *   <memesDir>/settings.json
 *   <memesDir>/packs/<pack-id>/manifest.json
 *   <memesDir>/packs/<pack-id>/memes_data.json
 *   <memesDir>/packs/<pack-id>/memes/<category>/*.{jpg,jpeg,png,gif,webp}
 */

import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { extname, join, normalize, relative, resolve, sep } from 'node:path'
import { z } from 'zod'

export const memeSettingsSchema = z.strictObject({
  enabled: z.boolean().default(true),
  sendProbability: z.number().min(0).max(1).default(0.45),
  cooldownSec: z.number().int().min(0).max(3600).default(30),
  promptInjectionEnabled: z.boolean().default(true),
  allowInPrivate: z.boolean().default(true),
  allowInGroup: z.boolean().default(true),
})

export type MemeSettings = z.infer<typeof memeSettingsSchema>

export const memeSettingsPatchSchema = memeSettingsSchema.partial()
export type MemeSettingsPatch = z.infer<typeof memeSettingsPatchSchema>

export interface MemeCategorySummary {
  readonly id: string
  readonly description: string
  readonly count: number
}

export interface MemePackInfo {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly enabled: boolean
  readonly imageCount: number
  readonly coverRelPath: string | null
  readonly categories: readonly MemeCategorySummary[]
  readonly installedAt: string
}

export interface MemeImageItem {
  readonly packId: string
  readonly category: string
  readonly fileName: string
  readonly relPath: string
  readonly absPath: string
  readonly mimeType: string
}

interface RegistryEntry {
  id: string
  name: string
  version: string
  enabled: boolean
  installed_at: string
}

interface RegistryFile {
  schema_version: number
  installed_packs: RegistryEntry[]
}

const IMAGE_EXT_MIME: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export function mimeForExtension(fileName: string): string | undefined {
  return IMAGE_EXT_MIME[extname(fileName).toLowerCase()]
}

async function readJsonSafe<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

export class MemePackStore {
  private settings: MemeSettings = memeSettingsSchema.parse({})
  private packs: MemePackInfo[] = []
  private imagesByPack = new Map<string, MemeImageItem[]>()
  private indexedAssetsByPack = new Map<string, Map<string, { absPath: string; mimeType: string }>>()
  private registry: RegistryFile = { schema_version: 1, installed_packs: [] }

  constructor(readonly rootDir: string) {}

  get packsDir(): string {
    return join(this.rootDir, 'packs')
  }

  private get registryPath(): string {
    return join(this.rootDir, 'registry.json')
  }

  private get settingsPath(): string {
    return join(this.rootDir, 'settings.json')
  }

  getSettings(): MemeSettings {
    return Object.freeze({ ...this.settings })
  }

  listPacks(): readonly MemePackInfo[] {
    return Object.freeze([...this.packs])
  }

  listPackImages(packId: string, category?: string, limit = 80): readonly MemeImageItem[] {
    const all = this.imagesByPack.get(packId) ?? []
    const filtered = category && category !== 'all'
      ? all.filter(item => item.category === category)
      : all
    return filtered.slice(0, Math.min(Math.max(1, limit), 400))
  }

  /** Return all categories aggregated across currently enabled packs. */
  enabledCategories(): readonly MemeCategorySummary[] {
    const map = new Map<string, { description: string; count: number }>()
    for (const pack of this.packs) {
      if (!pack.enabled) continue
      for (const cat of pack.categories) {
        const prev = map.get(cat.id)
        if (prev === undefined) {
          map.set(cat.id, { description: cat.description, count: cat.count })
        } else {
          prev.count += cat.count
          if (!prev.description && cat.description) prev.description = cat.description
        }
      }
    }
    return [...map.entries()]
      .map(([id, info]) => Object.freeze({ id, description: info.description, count: info.count }))
      .sort((a, b) => b.count - a.count)
  }

  /** Collect candidate images from enabled packs matching a category (case-insensitive / fuzzy). */
  findImagesForCategory(category: string): readonly MemeImageItem[] {
    const needle = category.trim().toLowerCase()
    if (!needle) return []
    const exact: MemeImageItem[] = []
    const fuzzy: MemeImageItem[] = []
    for (const pack of this.packs) {
      if (!pack.enabled) continue
      const items = this.imagesByPack.get(pack.id) ?? []
      for (const item of items) {
        const catLower = item.category.toLowerCase()
        if (catLower === needle) exact.push(item)
        else if (catLower.includes(needle) || needle.includes(catLower)) fuzzy.push(item)
      }
    }
    return exact.length > 0 ? exact : fuzzy
  }

  /**
   * Resolve an indexed asset inside `<rootDir>/packs/<packId>/` and verify via `realpath`
   * that symlinks or Windows directory junctions cannot escape the pack directory.
   */
  async resolveAssetPath(packId: string, relPath: string): Promise<{ absPath: string; mimeType: string } | undefined> {
    if (!packId || packId.includes('..') || packId.includes('/') || packId.includes('\\')) return undefined
    const normalizedKey = relPath.replace(/\\/gu, '/').replace(/^\/+/u, '')
    const indexed = this.indexedAssetsByPack.get(packId)?.get(normalizedKey)
    if (indexed === undefined) return undefined
    const packRoot = resolve(this.packsDir, packId)
    const candidate = resolve(packRoot, normalize(normalizedKey))
    if (!candidate.startsWith(`${packRoot}${sep}`)) return undefined
    try {
      const [realRoot, realCandidate] = await Promise.all([realpath(packRoot), realpath(candidate)])
      const rootLower = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot
      const candLower = process.platform === 'win32' ? realCandidate.toLowerCase() : realCandidate
      if (!candLower.startsWith(`${rootLower}${sep}`)) return undefined
      return { absPath: realCandidate, mimeType: indexed.mimeType }
    } catch {
      return undefined
    }
  }

  async reload(): Promise<void> {
    await mkdir(this.packsDir, { recursive: true })

    const rawSettings = await readJsonSafe<unknown>(this.settingsPath)
    if (rawSettings !== undefined) {
      const parsed = memeSettingsSchema.safeParse(rawSettings)
      if (parsed.success) this.settings = parsed.data
    }

    const rawRegistry = await readJsonSafe<RegistryFile>(this.registryPath)
    const regById = new Map<string, RegistryEntry>()
    if (rawRegistry && Array.isArray(rawRegistry.installed_packs)) {
      for (const entry of rawRegistry.installed_packs) {
        if (typeof entry?.id === 'string') regById.set(entry.id, entry)
      }
    }

    const entries = await readdir(this.packsDir, { withFileTypes: true }).catch(() => [])
    const nextPacks: MemePackInfo[] = []
    const nextImages = new Map<string, MemeImageItem[]>()
    const nextIndexedAssets = new Map<string, Map<string, { absPath: string; mimeType: string }>>()
    const nextRegistryEntries: RegistryEntry[] = []

    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue
      const folderId = dirent.name
      const packRoot = join(this.packsDir, folderId)
      const manifest = await readJsonSafe<{
        id?: string
        name?: string
        version?: string
        description?: string
        author?: string
        icon?: string
        previews?: string[]
        categories?: Record<string, { description?: string }>
      }>(join(packRoot, 'manifest.json'))
      const memesData = await readJsonSafe<Record<string, string>>(join(packRoot, 'memes_data.json'))

      const packId = folderId
      const name = (typeof manifest?.name === 'string' && manifest.name.trim()) || packId
      const version = (typeof manifest?.version === 'string' && manifest.version.trim()) || '1.0.0'
      const description = (typeof manifest?.description === 'string' && manifest.description.trim()) || ''
      const author = (typeof manifest?.author === 'string' && manifest.author.trim()) || ''
      const existingReg = regById.get(packId)
      const enabled = existingReg?.enabled ?? true
      const installedAt = existingReg?.installed_at ?? new Date().toISOString()

      const memesRoot = join(packRoot, 'memes')
      const catEntries = await readdir(memesRoot, { withFileTypes: true }).catch(() => [])
      const images: MemeImageItem[] = []
      const catSummaries: MemeCategorySummary[] = []

      for (const catDir of catEntries) {
        if (!catDir.isDirectory()) continue
        const catId = catDir.name
        const catPath = join(memesRoot, catId)
        const files = await readdir(catPath, { withFileTypes: true }).catch(() => [])
        let count = 0
        for (const f of files) {
          if (!f.isFile()) continue
          const mimeType = mimeForExtension(f.name)
          if (mimeType === undefined) continue
          const absPath = join(catPath, f.name)
          const relPath = relative(packRoot, absPath).replace(/\\/gu, '/')
          images.push(Object.freeze({
            packId,
            category: catId,
            fileName: f.name,
            relPath,
            absPath,
            mimeType,
          }))
          count += 1
        }
        if (count > 0) {
          const catDesc = memesData?.[catId] ?? manifest?.categories?.[catId]?.description ?? ''
          catSummaries.push(Object.freeze({ id: catId, description: catDesc, count }))
        }
      }

      // Also support flat packs where images sit directly inside `memes/`
      if (images.length === 0) {
        for (const f of catEntries) {
          if (!f.isFile()) continue
          const mimeType = mimeForExtension(f.name)
          if (mimeType === undefined) continue
          const absPath = join(memesRoot, f.name)
          const relPath = relative(packRoot, absPath).replace(/\\/gu, '/')
          images.push(Object.freeze({
            packId,
            category: 'general',
            fileName: f.name,
            relPath,
            absPath,
            mimeType,
          }))
        }
        if (images.length > 0) {
          catSummaries.push(Object.freeze({ id: 'general', description: '通用表情', count: images.length }))
        }
      }

      catSummaries.sort((a, b) => b.count - a.count)
      const assetIndex = new Map<string, { absPath: string; mimeType: string }>()
      for (const img of images) {
        assetIndex.set(img.relPath, { absPath: img.absPath, mimeType: img.mimeType })
      }
      const declaredCover = typeof manifest?.icon === 'string' && manifest.icon.trim()
        ? manifest.icon.trim().replace(/\\/gu, '/').replace(/^\/+/u, '')
        : manifest?.previews?.[0]?.replace(/\\/gu, '/').replace(/^\/+/u, '')
      let coverRelPath: string | null = images[0]?.relPath ?? null
      if (declaredCover) {
        const coverMime = mimeForExtension(declaredCover)
        const coverAbs = resolve(packRoot, normalize(declaredCover))
        if (coverMime !== undefined && coverAbs.startsWith(`${resolve(packRoot)}${sep}`)) {
          assetIndex.set(declaredCover, { absPath: coverAbs, mimeType: coverMime })
          coverRelPath = declaredCover
        }
      }

      nextImages.set(packId, images)
      nextIndexedAssets.set(packId, assetIndex)
      nextPacks.push(Object.freeze({
        id: packId,
        name,
        version,
        description,
        author,
        enabled,
        imageCount: images.length,
        coverRelPath,
        categories: Object.freeze(catSummaries),
        installedAt,
      }))
      nextRegistryEntries.push({
        id: packId,
        name,
        version,
        enabled,
        installed_at: installedAt,
      })
    }

    nextPacks.sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.imageCount - a.imageCount)
    this.packs = nextPacks
    this.imagesByPack = nextImages
    this.indexedAssetsByPack = nextIndexedAssets
    this.registry = { schema_version: 1, installed_packs: nextRegistryEntries }
  }

  async updateSettings(patch: MemeSettingsPatch): Promise<MemeSettings> {
    const cleanPatch = memeSettingsPatchSchema.parse(patch)
    this.settings = memeSettingsSchema.parse({ ...this.settings, ...cleanPatch })
    await mkdir(this.rootDir, { recursive: true })
    await writeFile(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8')
    return this.getSettings()
  }

  async setPackEnabled(packId: string, enabled: boolean): Promise<readonly MemePackInfo[]> {
    const found = this.registry.installed_packs.find(item => item.id === packId)
    if (found === undefined) throw new Error(`Meme pack '${packId}' not found.`)
    found.enabled = enabled
    await mkdir(this.rootDir, { recursive: true })
    await writeFile(this.registryPath, JSON.stringify(this.registry, null, 2), 'utf8')
    this.packs = this.packs.map(pack => (pack.id === packId ? Object.freeze({ ...pack, enabled }) : pack))
    return this.listPacks()
  }
}

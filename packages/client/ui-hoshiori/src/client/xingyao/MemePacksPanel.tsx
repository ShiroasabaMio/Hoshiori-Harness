import { useCallback, useEffect, useId, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HoshioriKey } from '../locales.ts'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface MemeCategorySummary {
  id: string
  description: string
  count: number
}

export interface MemePackInfo {
  id: string
  name: string
  version: string
  description: string
  author: string
  enabled: boolean
  imageCount: number
  coverRelPath: string | null
  categories: MemeCategorySummary[]
  installedAt: string
}

export interface MemeSettings {
  enabled: boolean
  sendProbability: number
  cooldownSec: number
  promptInjectionEnabled: boolean
  allowInPrivate: boolean
  allowInGroup: boolean
}

export interface MemeOverview {
  memesDir: string
  settings: MemeSettings
  packs: MemePackInfo[]
  totalImages: number
  enabledImages: number
  categories: MemeCategorySummary[]
}

export interface MemeImageItem {
  packId: string
  category: string
  fileName: string
  relPath: string
  mimeType: string
}

const MEMES_BASE = '/api/hoshiori/memes'

const memeSwitches = [
  { field: 'enabled', label: 'space.memeEnabled', description: 'space.memeEnabledHint' },
  { field: 'promptInjectionEnabled', label: 'space.memePrompt', description: 'space.memePromptHint' },
  { field: 'allowInPrivate', label: 'space.memePrivate', description: 'space.memePrivateHint' },
  { field: 'allowInGroup', label: 'space.memeGroup', description: 'space.memeGroupHint' },
] as const satisfies ReadonlyArray<{
  field: keyof Pick<MemeSettings, 'enabled' | 'promptInjectionEnabled' | 'allowInPrivate' | 'allowInGroup'>
  label: HoshioriKey
  description: HoshioriKey
}>

/** Read or update a profile-owned meme settings resource. */
export async function fetchMemesJson<T>(path: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${MEMES_BASE}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    })
    const body = await res.json() as { ok?: boolean; data?: T; error?: { message?: string } }
    if (body.ok === true && body.data !== undefined) return { ok: true, data: body.data }
    return { ok: false, message: body.error?.message ?? `请求失败（HTTP ${res.status}）` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '无法连接到表情包插件服务。' }
  }
}

function assetUrl(packId: string, relPath: string): string {
  return `${MEMES_BASE}/asset?packId=${encodeURIComponent(packId)}&rel=${encodeURIComponent(relPath)}`
}

/**
 * Visual Meme Pack Manager compatible with AstrBot `meme_manager` pack directories.
 */
export function MemePacksPanel({ t }: PropsLocale<'hoshiori'>) {
  const switchDescriptionId = useId()
  const [overview, setOverview] = useState<MemeOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [selectedPackId, setSelectedPackId] = useState<string>('')
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [items, setItems] = useState<MemeImageItem[]>([])
  const [loadingItems, setLoadingItems] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    const res = await fetchMemesJson<MemeOverview>('/overview', { method: 'GET' })
    setLoading(false)
    if (res.ok) {
      setOverview(res.data)
      setSelectedPackId(prev => (prev && res.data.packs.some(p => p.id === prev) ? prev : (res.data.packs[0]?.id ?? '')))
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (!selectedPackId) {
      setItems([])
      return
    }
    let active = true
    setLoadingItems(true)
    const qs = new URLSearchParams({ packId: selectedPackId, category: selectedCategory, limit: '96' }).toString()
    void fetchMemesJson<MemeImageItem[]>(`/pack-items?${qs}`, { method: 'GET' }).then((res) => {
      if (!active) return
      setLoadingItems(false)
      if (res.ok) setItems(res.data)
    })
    return () => { active = false }
  }, [selectedPackId, selectedCategory])

  const patchSettings = async (patch: Partial<MemeSettings>): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await fetchMemesJson<MemeOverview>('/settings', {
      method: 'POST',
      body: JSON.stringify(patch),
    })
    setSaving(false)
    if (res.ok) {
      setOverview(res.data)
      setBanner({ kind: 'success', message: '表情包策略已保存并立即生效。' })
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }

  const togglePack = async (packId: string, enabled: boolean): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await fetchMemesJson<MemeOverview>('/pack-toggle', {
      method: 'POST',
      body: JSON.stringify({ packId, enabled }),
    })
    setSaving(false)
    if (res.ok) {
      setOverview(res.data)
      setBanner({ kind: 'success', message: enabled ? '已启用该表情包图包。' : '已停用该表情包图包。' })
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }

  const reloadPacks = async (): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await fetchMemesJson<MemeOverview>('/reload', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    setSaving(false)
    if (res.ok) {
      setOverview(res.data)
      setBanner({ kind: 'success', message: `重新扫描完成：共发现 ${res.data.packs.length} 个图包，${res.data.totalImages} 张表情。` })
    } else {
      setBanner({ kind: 'error', message: res.message })
    }
  }

  if (loading && overview === null) {
    return <div className={css.routeEmptyState}>正在加载表情包图库…</div>
  }

  if (overview === null) {
    return (
      <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
        <span>{banner?.message ?? '表情包插件（hoshiori-memes）尚未挂载，请重启 Hoshiori Core 后刷新。'}</span>
      </div>
    )
  }

  const settings = overview.settings
  const selectedPack = overview.packs.find(p => p.id === selectedPackId) ?? overview.packs[0]

  return (
    <div className={channelCss.workbenchMain}>
      {banner !== null && (
        <div className={clsx(channelCss.banner, banner.kind === 'success' ? channelCss.bannerSuccess : channelCss.bannerError)} role="status">
          <span>{banner.message}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className={css.kpiRow}>
        <div className={css.kpiCard}>
          <span className={css.kpiLabel}>已安装图包</span>
          <strong className={css.kpiValue}>{overview.packs.length}</strong>
          <span className={css.kpiHint}>兼容 AstrBot meme_manager</span>
        </div>
        <div className={css.kpiCard}>
          <span className={css.kpiLabel}>已启用表情</span>
          <strong className={css.kpiValue}>{overview.enabledImages}</strong>
          <span className={css.kpiHint}>图库总计 {overview.totalImages} 张</span>
        </div>
        <div className={css.kpiCard}>
          <span className={css.kpiLabel}>情绪类别</span>
          <strong className={css.kpiValue}>{overview.categories.length}</strong>
          <span className={css.kpiHint}>模型可用 [meme:类别] 触发</span>
        </div>
        <div className={css.kpiCard}>
          <span className={css.kpiLabel}>发图冷却 / 概率</span>
          <strong className={css.kpiValue}>{settings.cooldownSec}s</strong>
          <span className={css.kpiHint}>基础概率 {Math.round(settings.sendProbability * 100)}%</span>
        </div>
      </div>

      {/* Section 01: Strategy */}
      <section className={channelCss.card} aria-label="表情包发送策略">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>01</span>
              <h3 className={channelCss.cardTitle}>表情包发送与防刷屏策略</h3>
            </div>
            <p className={channelCss.cardDescription}>
              图包目录：<code>{overview.memesDir}\packs</code>（将任意 AstrBot 表情包文件夹放进去，点「重新扫描」即可热加载）
            </p>
          </div>
          <button
            type="button"
            className={channelCss.buttonPrimary}
            disabled={saving}
            onClick={() => { void reloadPacks() }}
          >
            {saving ? '扫描中…' : '重新扫描图包'}
          </button>
        </div>

        <div className={channelCss.formGrid}>
          {memeSwitches.map(({ field, label, description }) => (
            <div key={field} className={channelCss.toggleRow}>
              <div className={channelCss.toggleInfo}>
                <span className={channelCss.toggleTitle}>{t(label)}</span>
                <span className={channelCss.toggleDesc} id={switchDescriptionId + field}>{t(description)}</span>
              </div>
              <Switch
                checked={settings[field]}
                disabled={saving}
                label={t(label)}
                describedBy={switchDescriptionId + field}
                onChange={(checked) => { void patchSettings({ [field]: checked }) }}
              />
            </div>
          ))}
        </div>
      </section>

      {/* Section 02: Installed Packs */}
      <section className={channelCss.card} aria-label="已安装表情包图包">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>02</span>
              <h3 className={channelCss.cardTitle}>已安装图包</h3>
            </div>
            <p className={channelCss.cardDescription}>
              点选任意图包可在下方预览全部表情缩略图，开关即时生效。
            </p>
          </div>
        </div>

        <div className={css.personaGrid}>
          {overview.packs.map((pack) => {
            const isSelected = pack.id === selectedPack?.id
            return (
              <div
                key={pack.id}
                className={clsx(
                  css.personaCard,
                  pack.enabled && css.personaCardActive,
                  isSelected && css.personaCardEditing,
                )}
              >
                <div className={css.memePackHead}>
                  {pack.coverRelPath !== null && (
                    <img
                      className={css.memePackCover}
                      src={assetUrl(pack.id, pack.coverRelPath)}
                      alt={pack.name}
                      loading="lazy"
                    />
                  )}
                  <div className={css.memePackMeta}>
                    <div className={css.presetTitleRow}>
                      <strong className={css.personaCardTitle}>{pack.name}</strong>
                      <span className={clsx(channelCss.badge, pack.enabled ? channelCss.badgeSuccess : channelCss.badgeNeutral)}>
                        {pack.enabled ? '已启用' : '已停用'}
                      </span>
                    </div>
                    <span className={channelCss.fieldHint}>
                      {pack.imageCount} 张 · {pack.categories.length} 个类别 · v{pack.version}
                    </span>
                    {pack.description && <p className={css.personaCardDesc}>{pack.description}</p>}
                  </div>
                </div>
                <div className={css.personaCardActions}>
                  <button
                    type="button"
                    className={channelCss.buttonSecondary}
                    onClick={() => {
                      setSelectedPackId(pack.id)
                      setSelectedCategory('all')
                    }}
                  >
                    {isSelected ? '正在浏览' : '浏览图库'}
                  </button>
                  <button
                    type="button"
                    className={channelCss.buttonSecondary}
                    disabled={saving}
                    onClick={() => { void togglePack(pack.id, !pack.enabled) }}
                  >
                    {pack.enabled ? '停用' : '启用'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Section 03: Visual Sticker Gallery */}
      {selectedPack !== undefined && (
        <section className={channelCss.card} aria-label="表情包画廊预览">
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <div className={css.presetTitleRow}>
                <span className={css.sectionIndex}>03</span>
                <h3 className={channelCss.cardTitle}>图库预览 · {selectedPack.name}</h3>
              </div>
              <p className={channelCss.cardDescription}>
                按情绪类别筛选预览（最多展示前 96 张）。
              </p>
            </div>
          </div>

          <div className={css.quickChipRow}>
            <button
              type="button"
              className={clsx(css.quickChip, selectedCategory === 'all' && css.quickChipActive)}
              onClick={() => { setSelectedCategory('all') }}
            >
              全部 ({selectedPack.imageCount})
            </button>
            {selectedPack.categories.map(cat => (
              <button
                key={cat.id}
                type="button"
                className={clsx(css.quickChip, selectedCategory === cat.id && css.quickChipActive)}
                title={cat.description || cat.id}
                onClick={() => { setSelectedCategory(cat.id) }}
              >
                {cat.id} ({cat.count})
              </button>
            ))}
          </div>

          {loadingItems
            ? <div className={css.routeEmptyState}>正在加载缩略图…</div>
            : (
              <div className={css.memeGalleryGrid}>
                {items.map(item => (
                  <figure key={item.relPath} className={css.memeTile} title={`${item.category} / ${item.fileName}`}>
                    <img
                      className={css.memeTileImg}
                      src={assetUrl(item.packId, item.relPath)}
                      alt={item.fileName}
                      loading="lazy"
                    />
                    <figcaption className={css.memeTileCap}>{item.category}</figcaption>
                  </figure>
                ))}
              </div>
            )}
        </section>
      )}
    </div>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  HoshioriEmblem,
  IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  createOneBotApiClient,
  type OneBotApiClient,
  type RuntimeStatus as OneBotRuntimeStatus,
} from '../channels/onebot-api.ts'
import { CommunicationChannelsSection } from '../channels/CommunicationChannelsSection.tsx'
import { StatusBadge } from '../channels/StatusBadge.tsx'
import {
  createXingyaoApiClient,
  type XingyaoApiClient,
  type XingyaoIdentity,
  type XingyaoIdentityInput,
  type XingyaoMemory,
  type XingyaoMemoryInput,
  type XingyaoMemoryQuery,
  type XingyaoRelation,
  type XingyaoRelationInput,
  type XingyaoStatus,
} from './xingyao-api.ts'
import { IdentityEditorPanel } from './IdentityEditorPanel.tsx'
import { MemoryVaultPanel } from './MemoryVaultPanel.tsx'
import { RelationsPanel } from './RelationsPanel.tsx'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export type XingyaoTabId = 'overview' | 'identity' | 'memory' | 'relations' | 'channels' | 'modules'

export interface XingyaoSpaceInjected {
  /** Navigate back to the active conversation workspace. */
  returnToChat: () => void
  /** Optional custom API clients for testing. */
  xingyaoApi?: XingyaoApiClient | undefined
  onebotApi?: OneBotApiClient | undefined
}

export type XingyaoSpacePageProps =
  PropsRuntime<'main'> & PropsLocale<'settings'> & InjectFace<XingyaoSpaceInjected>

/** Sidebar panel icon for Xingyao Space (Hoshiori geometric star-weave emblem). */
export function XingyaoPanelIcon({ size = 16 }: { size?: number | undefined }) {
  return <HoshioriEmblem size={size} />
}

const PLANNED_MODULES = [
  {
    id: 'emotion',
    code: 'MOD-02',
    title: '情绪状态（Emotion）',
    phase: 'Phase 2 预留',
    description: '追踪星瑶的短期情绪曲线、陪伴语调自适应与亲密度上下文。',
  },
  {
    id: 'knowledge',
    code: 'MOD-03',
    title: '知识图谱（Knowledge）',
    phase: 'Phase 2 预留',
    description: '结构化沉淀项目知识库、Obsidian 双链语义图谱与多跳检索。',
  },
  {
    id: 'decision',
    code: 'MOD-04',
    title: '自主目标与 Worker 调度（Decision / Workers）',
    phase: 'Phase 3 预留',
    description: '主动日程跟进、后台子 Agent 编排监督与跨会话任务协同。',
  },
] as const

/** Strip raw inline markdown markers for clean editorial excerpts without mutating stored data. */
function cleanExcerpt(raw: string): string {
  return raw
    .replaceAll(/\*\*(.*?)\*\*/g, '$1')
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/^\s*[-*]\s+/gm, '· ')
    .replaceAll(/\s+/g, ' ')
    .trim()
}

/**
 * Xingyao Space (星瑶模式专属主窗口).
 * Unified subject console integrating Overview, Identity, Memory & Obsidian,
 * Cross-Channel Relations, OneBot 11 Channels, and future Cognitive Modules.
 */
export function XingyaoSpacePage({
  returnToChat,
  xingyaoApi: injectedXingyaoApi,
  onebotApi: injectedOneBotApi,
  t,
  ...runtimeProps
}: XingyaoSpacePageProps) {
  const xingyaoApi = useMemo(() => injectedXingyaoApi ?? createXingyaoApiClient(), [injectedXingyaoApi])
  const onebotApi = useMemo(() => injectedOneBotApi ?? createOneBotApiClient(), [injectedOneBotApi])

  const [activeTab, setActiveTab] = useState<XingyaoTabId>('overview')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [status, setStatus] = useState<XingyaoStatus | null>(null)
  const [identity, setIdentity] = useState<XingyaoIdentity | null>(null)
  const [relations, setRelations] = useState<XingyaoRelation[]>([])
  const [memories, setMemories] = useState<XingyaoMemory[]>([])
  const [memoryQuery, setMemoryQuery] = useState<XingyaoMemoryQuery>({ includeArchived: false })
  const [loadingMemories, setLoadingMemories] = useState(false)
  const [onebotStatus, setOnebotStatus] = useState<OneBotRuntimeStatus | null>(null)
  const [onebotFriends, setOnebotFriends] = useState<string[]>([])
  const [onebotSelfId, setOnebotSelfId] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [speechIdx, setSpeechIdx] = useState(0)

  const speechLines = useMemo(() => [
    '星轨同步完成啦，今天想先写点代码，还是随便聊会儿天？',
    'Obsidian 记忆库和本地会话已经连上，有什么新想法随时告诉我。',
    '立绘展示位已经先用星织纹章占好位置啦，等美术素材到了直接换上！',
    '所有通道都在安静待命中——需要我帮忙整理任务或排查问题吗？',
  ], [])

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const fetchMemories = useCallback(async (query: XingyaoMemoryQuery) => {
    setLoadingMemories(true)
    const res = await xingyaoApi.listMemories(query)
    if (!mountedRef.current) return
    setLoadingMemories(false)
    if (res.ok) setMemories(res.data)
  }, [xingyaoApi])

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    const [statusRes, identityRes, relationsRes, memoriesRes, obStatusRes, obFriendsRes] = await Promise.all([
      xingyaoApi.getStatus(),
      xingyaoApi.getIdentity(),
      xingyaoApi.listRelations(),
      xingyaoApi.listMemories(memoryQuery),
      onebotApi.getStatus(),
      onebotApi.getFriends(),
    ])
    if (!mountedRef.current) return
    setLoading(false)

    if (!statusRes.ok) {
      setLoadError(statusRes.error.message)
      return
    }
    setStatus(statusRes.data)
    if (identityRes.ok) setIdentity(identityRes.data)
    if (relationsRes.ok) setRelations(relationsRes.data)
    if (memoriesRes.ok) setMemories(memoriesRes.data)
    if (obStatusRes.ok) {
      setOnebotStatus(obStatusRes.data)
      setOnebotSelfId(obStatusRes.data.selfId ?? obStatusRes.data.appliedConfig?.connection.selfId ?? null)
    }
    if (obFriendsRes.ok) setOnebotFriends(obFriendsRes.data.allowUserIds)
  }, [memoryQuery, onebotApi, xingyaoApi])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const handleSaveIdentity = async (input: XingyaoIdentityInput): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.updateIdentity(input)
    if (!mountedRef.current) return
    setSaving(false)
    if (res.ok) {
      setIdentity(res.data)
      setStatus(prev => (prev === null ? prev : { ...prev, identityRevision: res.data.revision }))
      setBanner({ kind: 'success', message: `星瑶人格已保存（版本 r${res.data.revision}），下一轮对话立即生效。` })
    } else {
      setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    }
  }

  const handleSaveMemory = async (input: XingyaoMemoryInput): Promise<boolean> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.saveMemory(input)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      setBanner({ kind: 'success', message: input.id ? '记忆已更新。' : '新记忆已保存，并按规则同步至长期记忆库。' })
      void fetchMemories(memoryQuery)
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const handleDeleteMemory = async (id: string): Promise<void> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.deleteMemory(id)
    if (!mountedRef.current) return
    setSaving(false)
    if (res.ok) {
      setMemories(prev => prev.filter(item => item.id !== id))
      setBanner({ kind: 'success', message: '记忆已删除。' })
    } else {
      setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    }
  }

  const handleBindRelation = async (input: XingyaoRelationInput): Promise<boolean> => {
    setSaving(true)
    setBanner(null)
    const res = await xingyaoApi.bindRelation(input)
    if (!mountedRef.current) return false
    setSaving(false)
    if (res.ok) {
      const listRes = await xingyaoApi.listRelations()
      if (mountedRef.current && listRes.ok) {
        setRelations(listRes.data)
        setStatus(prev => (prev === null ? prev : { ...prev, relationCount: listRes.data.length }))
      }
      setBanner({ kind: 'success', message: `已将 ${input.displayName} 绑定至关系 ${input.relationId}。` })
      return true
    }
    setBanner({ kind: 'error', message: `${res.error.message}（${res.error.code}）` })
    return false
  }

  const relationIds = useMemo(
    () => [...new Set(relations.map(r => r.relationId))],
    [relations],
  )

  const obsidianCount = useMemo(
    () => memories.filter(m => m.id.startsWith('obsidian:')).length,
    [memories],
  )

  const tabs: Array<{ id: XingyaoTabId; label: string }> = [
    { id: 'overview', label: '总览' },
    { id: 'identity', label: '人格身份' },
    { id: 'memory', label: `记忆库 (${memories.length})` },
    { id: 'relations', label: `关系 (${relations.length})` },
    { id: 'channels', label: '通信通道' },
    { id: 'modules', label: '认知模块' },
  ]

  return (
    <div className={css.workspace} data-xingyao-space="true">
      {/* Monumental Architectural Depth Watermark — Unmistakable Hoshiori Signature */}
      <div className={css.depthWatermark} aria-hidden="true">
        <span className={css.depthWatermarkKanji}>星織り</span>
      </div>

      <div className={css.inner}>
        {/* Minimalist Editorial Index Bar — Zero Box Chrome */}
        <header className={css.observatoryBar}>
          <nav className={css.tabBar} role="tablist" aria-label="星瑶空间导航">
            {tabs.map((tab, idx) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={clsx(css.tab, activeTab === tab.id && css.tabActive)}
                onClick={() => {
                  setActiveTab(tab.id)
                  setBanner(null)
                }}
              >
                <span className={css.tabIndex} aria-hidden="true">0{idx + 1}</span>
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>

          <div className={css.barActions}>
            <button
              type="button"
              className={css.quietAction}
              disabled={loading}
              onClick={() => { void loadAll() }}
            >
              <IconRefreshOutlineRegular size={13} />
              <span>{loading ? '同步中…' : '刷新'}</span>
            </button>
            {activeTab !== 'overview' && (
              <button
                type="button"
                className={css.enterChatCompact}
                onClick={returnToChat}
              >
                进入与星瑶对话
              </button>
            )}
          </div>
        </header>

        {banner !== null && (
          <div
            className={clsx(
              channelCss.banner,
              banner.kind === 'success' ? channelCss.bannerSuccess : channelCss.bannerError,
            )}
            role={banner.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{banner.message}</span>
          </div>
        )}

        {loadError !== null && activeTab !== 'channels' && (
          <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
            <span>加载星瑶主体状态失败：{loadError}</span>
            <button type="button" className={channelCss.buttonSecondary} onClick={() => { void loadAll() }}>
              重试
            </button>
          </div>
        )}

        {/* TAB 1: OVERVIEW — Celestial Loom & Living Sanctuary */}
        {activeTab === 'overview' && (
          <div className={css.observatoryShell}>
            <div className={css.observatoryGrid}>
              {/* Left Dominant Stage (58%): Sanctuary Aperture + Monumental Presence */}
              <section className={css.presenceStage} aria-label="星瑶主体存在舞台">
                {/* Sanctuary Aperture — Living Astrolabe now, seamlessly hosts 立绘 / Live2D later */}
                <div
                  className={css.sanctuaryAperture}
                  aria-hidden="true"
                  onPointerMove={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    const x = ((event.clientX - rect.left) / rect.width - 0.5) * 14
                    const y = ((event.clientY - rect.top) / rect.height - 0.5) * 14
                    event.currentTarget.style.setProperty('--ho-tilt-x', `${x.toFixed(1)}px`)
                    event.currentTarget.style.setProperty('--ho-tilt-y', `${y.toFixed(1)}px`)
                  }}
                  onPointerLeave={(event) => {
                    event.currentTarget.style.setProperty('--ho-tilt-x', '0px')
                    event.currentTarget.style.setProperty('--ho-tilt-y', '0px')
                  }}
                >
                  <div className={css.sanctuaryAura} />
                  <span className={clsx(css.cornerTick, css.cornerTL)} />
                  <span className={clsx(css.cornerTick, css.cornerTR)} />
                  <span className={clsx(css.cornerTick, css.cornerBL)} />
                  <span className={clsx(css.cornerTick, css.cornerBR)} />

                  <div className={css.sanctuaryTopCoord}>
                    <span>✦ 35.6°N</span>
                    <span>ARC // 002</span>
                  </div>

                  {/* Reserved Portrait / Live2D Stage Layer — Geometric Star-Weave Astrolabe */}
                  <div className={css.astrolabeWrap}>
                    <svg className={css.astrolabeSvg} viewBox="0 0 260 260" fill="none">
                      {/* Outer slow meridian ring with gold starlight nodes */}
                      <g className={css.astrolabeOrbitSlow}>
                        <circle cx="130" cy="130" r="116" stroke="currentColor" strokeOpacity="0.18" strokeWidth="0.8" strokeDasharray="2 7" />
                        <circle cx="130" cy="130" r="102" stroke="currentColor" strokeOpacity="0.11" strokeWidth="0.7" />
                        <circle cx="246" cy="130" r="3" className={css.astrolabeGoldFill} />
                        <circle cx="14" cy="130" r="2" fill="currentColor" fillOpacity="0.4" />
                        <path d="M130 8v12M130 240v12" className={css.astrolabeGoldStroke} strokeWidth="1.2" />
                      </g>
                      {/* Counter-rotating inner orbital ellipse */}
                      <g className={css.astrolabeOrbitReverse}>
                        <ellipse cx="130" cy="130" rx="94" ry="34" transform="rotate(-24 130 130)" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1" />
                        <ellipse cx="130" cy="130" rx="82" ry="28" transform="rotate(28 130 130)" stroke="currentColor" strokeOpacity="0.22" strokeWidth="0.9" strokeDasharray="4 6" />
                      </g>
                      {/* Coordinate crosshairs */}
                      <path d="M130 24v12M130 224v12M24 130h12M224 130h12" stroke="currentColor" strokeOpacity="0.24" strokeWidth="0.9" />
                      {/* Stylized geometric cat-ear silhouette crown */}
                      <path d="M88 112L99 72L120 96H140L161 72L172 112" stroke="currentColor" strokeOpacity="0.58" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      {/* Breathing 4-point star-weave core */}
                      <g className={css.astrolabeCore}>
                        <path d="M130 86L139 121L174 130L139 139L130 174L121 139L86 130L121 121Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                        <path d="M130 104L134 126L156 130L134 134L130 156L126 134L104 130L126 126Z" className={css.astrolabeGoldFill} fillOpacity="0.32" />
                        <circle cx="130" cy="130" r="4" className={css.astrolabeGoldFill} />
                      </g>
                    </svg>
                  </div>

                  <div className={css.sanctuaryFootCoord}>
                    <span>PRESENCE STAGE</span>
                    <span className={css.sanctuaryFootGold}>✦ STANDBY</span>
                  </div>
                </div>

                <div className={css.presenceCopy}>
                  <div className={css.presenceMetaRow}>
                    <span className={css.presenceStamp}>HOSHIORI // SUBJECT 002</span>
                    <span className={css.presenceStatusInline}>
                      <span className={clsx(css.pulseDot, status ? css.pulseOnline : css.pulseIdle)} aria-hidden="true" />
                      <span>{status ? '主体在线' : '加载中'}</span>
                    </span>
                    {status && (
                      <span className={css.presenceRevision}>人格 r{status.identityRevision}</span>
                    )}
                  </div>

                  <div className={css.presenceTitleBlock}>
                    <h1 className={css.presenceDisplayTitle}>
                      <span>{identity?.name ?? '星瑶'}</span>
                      <span className={css.presenceDisplayRuby}>XINGYAO</span>
                    </h1>
                    <div className={css.presenceRule} aria-hidden="true">
                      <span className={css.presenceRuleGold} />
                      <span className={css.presenceRuleLine} />
                    </div>
                  </div>

                  <button
                    type="button"
                    className={css.voiceQuote}
                    onClick={() => { setSpeechIdx(i => (i + 1) % speechLines.length) }}
                    title="点击切换星瑶此刻的话"
                  >
                    <span key={speechIdx} className={css.voiceText}>{speechLines[speechIdx]}</span>
                    <span className={css.voiceSwitchHint}>
                      <span>0{speechIdx + 1} / 0{speechLines.length}</span>
                      <span>·</span>
                      <span>换一句 ↻</span>
                    </span>
                  </button>

                  <div className={css.presencePrimaryRow}>
                    <button
                      type="button"
                      className={css.enterChatHero}
                      onClick={returnToChat}
                    >
                      <span>进入与星瑶对话</span>
                      <span className={css.enterChatArrow} aria-hidden="true">→</span>
                    </button>
                    <button
                      type="button"
                      className={css.quietLink}
                      onClick={() => { setActiveTab('identity') }}
                    >
                      人格档案
                    </button>
                    <button
                      type="button"
                      className={css.quietLink}
                      onClick={() => { setActiveTab('memory') }}
                    >
                      写入记忆
                    </button>
                  </div>
                </div>
              </section>

              {/* Right Quiet Editorial Ledger (42%): Meridian-Separated Index, Zero Card Boxes */}
              <aside className={css.catalogColumn} aria-label="星瑶状态目录">
                {/* 01 / CHANNELS */}
                <section className={css.catalogSection} aria-label="接入渠道连通状态">
                  <div className={css.catalogHead}>
                    <span className={css.catalogCode}>01 / CHANNELS</span>
                    <button type="button" className={css.catalogLink} onClick={() => { setActiveTab('channels') }}>
                      管理通道 →
                    </button>
                  </div>
                  <div className={css.catalogRow}>
                    <div className={css.catalogRowMain}>
                      <span className={css.catalogRowTitle}>WebUI 本地对话</span>
                      <span className={css.catalogRowSub}>web / local / owner</span>
                    </div>
                    <span className={css.inlineOnline}>● 在线</span>
                  </div>
                  <div className={css.catalogRow}>
                    <div className={css.catalogRowMain}>
                      <span className={css.catalogRowTitle}>OneBot 11 · SnowLuma QQ</span>
                      <span className={clsx(css.catalogRowSub, channelCss.mono)}>
                        {onebotSelfId ? `Bot QQ ${onebotSelfId}` : '未配置或未连接'}
                      </span>
                    </div>
                    {onebotStatus !== null ? (
                      <StatusBadge state={onebotStatus.state} />
                    ) : (
                      <span className={css.inlineMuted}>未挂载</span>
                    )}
                  </div>
                </section>

                {/* 02 / MEMORY STREAM */}
                <section className={css.catalogSection} aria-label="近期记忆摘录">
                  <div className={css.catalogHead}>
                    <span className={css.catalogCode}>
                      02 / MEMORY · {memories.length} 条（OBSIDIAN {obsidianCount}）
                    </span>
                    <button type="button" className={css.catalogLink} onClick={() => { setActiveTab('memory') }}>
                      全部记忆 →
                    </button>
                  </div>
                  {memories.length === 0 ? (
                    <p className={css.catalogEmpty}>星轨记忆库暂为空白，可随时记录新的长期记忆。</p>
                  ) : (
                    memories.slice(0, 3).map(mem => (
                      <div key={mem.id} className={css.memoryLine}>
                        <span className={css.memoryTag}>{mem.tags[0] ?? mem.kind}</span>
                        <span className={css.memoryExcerpt}>{cleanExcerpt(mem.content)}</span>
                      </div>
                    ))
                  )}
                </section>

                {/* 03 / COGNITION */}
                <section className={css.catalogSection} aria-label="认知模块状态">
                  <div className={css.catalogHead}>
                    <span className={css.catalogCode}>03 / COGNITION</span>
                    <button type="button" className={css.catalogLink} onClick={() => { setActiveTab('modules') }}>
                      架构蓝图 →
                    </button>
                  </div>
                  <div className={css.cognitionStrip}>
                    {(status?.modules ?? ['memory']).map(mod => (
                      <span key={mod} className={css.cognitionActive}>
                        <span className={css.cognitionDot} aria-hidden="true" />
                        <span>{mod}</span>
                      </span>
                    ))}
                    <span className={css.cognitionTrackLine} aria-hidden="true" />
                    {PLANNED_MODULES.map(mod => (
                      <span key={mod.id} className={css.cognitionPlanned}>
                        {mod.id}
                      </span>
                    ))}
                  </div>
                </section>

                {/* 04 / RELATIONS */}
                <section className={css.catalogSection} aria-label="跨渠道关系概览">
                  <div className={css.catalogHead}>
                    <span className={css.catalogCode}>04 / RELATIONS</span>
                    <button type="button" className={css.catalogLink} onClick={() => { setActiveTab('relations') }}>
                      关系图谱 →
                    </button>
                  </div>
                  <div className={css.catalogRow}>
                    <span className={css.catalogRowTitle}>
                      已绑定 {status?.relationCount ?? relations.length} 条跨渠道身份
                    </span>
                    <span className={css.catalogRowSub}>{relationIds.length} 组关系</span>
                  </div>
                </section>
              </aside>
            </div>

            {/* Quiet Sanctuary Colophon — Grounds the Full Viewport Composition */}
            <footer className={css.sanctuaryColophon} aria-hidden="true">
              <div className={css.colophonGroup}>
                <span className={css.colophonStar}>✦</span>
                <span>HOSHIORI // STAR-WEAVE COGNITIVE HARNESS</span>
              </div>
              <div className={css.colophonGroup}>
                <span>MEMORY {memories.length}</span>
                <span>·</span>
                <span>OBSIDIAN {obsidianCount}</span>
                <span>·</span>
                <span>RELATIONS {status?.relationCount ?? relations.length}</span>
              </div>
            </footer>
          </div>
        )}

        {/* TAB 2: IDENTITY */}
        {activeTab === 'identity' && identity !== null && (
          <IdentityEditorPanel
            identity={identity}
            saving={saving}
            onSave={handleSaveIdentity}
          />
        )}

        {/* TAB 3: MEMORY & OBSIDIAN */}
        {activeTab === 'memory' && (
          <MemoryVaultPanel
            memories={memories}
            loading={loadingMemories}
            saving={saving}
            relationIds={relationIds}
            query={memoryQuery}
            onChangeQuery={(next) => {
              setMemoryQuery(next)
              void fetchMemories(next)
            }}
            onRefresh={() => { void fetchMemories(memoryQuery) }}
            onSaveMemory={handleSaveMemory}
            onDeleteMemory={handleDeleteMemory}
          />
        )}

        {/* TAB 4: RELATIONS */}
        {activeTab === 'relations' && (
          <RelationsPanel
            relations={relations}
            onebotFriends={onebotFriends}
            onebotSelfId={onebotSelfId}
            saving={saving}
            onBindRelation={handleBindRelation}
          />
        )}

        {/* TAB 5: CHANNELS (Shared OneBot 11 & SnowLuma UI) */}
        {activeTab === 'channels' && (
          <CommunicationChannelsSection
            {...runtimeProps}
            t={t}
            close={returnToChat}
            api={onebotApi}
          />
        )}

        {/* TAB 6: COGNITIVE MODULES EXTENSIBILITY */}
        {activeTab === 'modules' && (
          <section className={css.blueprintSection} aria-label="认知模块架构蓝图">
            <div className={channelCss.cardHeader}>
              <div className={channelCss.cardTitleGroup}>
                <h3 className={channelCss.cardTitle}>认知模块扩展槽位（Cognitive Modules）</h3>
                <p className={channelCss.cardDescription}>
                  展示当前已挂载及 Phase 2 / Phase 3 规划中的认知能力模块，随着后端注册新模块将自动点亮。
                </p>
              </div>
              <span className={css.catalogCode}>ACTIVE 1 / 4 SLOTS</span>
            </div>

            {/* Active Mounted Core Module — Prominent Celestial Blueprint */}
            <article className={css.moduleCoreHero}>
              <div className={css.moduleCoreMain}>
                <div className={css.moduleCoreEyebrow}>
                  <span className={css.presenceStamp}>MOD-01 // MOUNTED CORE</span>
                  <span className={clsx(channelCss.badge, channelCss.badgeSuccess)}>
                    <span className={channelCss.badgeDot} aria-hidden="true" />
                    <span>运行中</span>
                  </span>
                </div>
                <h4 className={css.moduleCoreTitle}>长期记忆（xingyao-memory）</h4>
                <p className={css.moduleCoreDesc}>
                  支持 <code className={css.inlineCode}>global</code> / <code className={css.inlineCode}>owner</code> /{' '}
                  <code className={css.inlineCode}>relation</code> 三级隐私隔离、Turn 召回与 Obsidian{' '}
                  <code className={css.inlineCode}>cat_memory: v1</code> 双向热同步。
                </p>
                <div className={css.moduleCoreStats}>
                  <span>已索引 <strong>{memories.length}</strong> 条记忆</span>
                  <span>·</span>
                  <span>Obsidian 同步 <strong>{obsidianCount}</strong> 条</span>
                  <span>·</span>
                  <button type="button" className={css.catalogLink} onClick={() => { setActiveTab('memory') }}>
                    前往记忆库 →
                  </button>
                </div>
              </div>
              <svg className={css.moduleCoreDiagram} viewBox="0 0 120 120" fill="none" aria-hidden="true">
                <circle cx="60" cy="60" r="46" stroke="currentColor" strokeOpacity="0.18" strokeWidth="0.9" strokeDasharray="3 6" />
                <ellipse cx="60" cy="60" rx="40" ry="15" transform="rotate(-24 60 60)" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1" />
                <path d="M60 36L65 55L84 60L65 65L60 84L55 65L36 60L55 55Z" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.2" />
                <circle cx="60" cy="60" r="3" className={css.astrolabeGoldFill} />
              </svg>
            </article>

            {/* Future Planned Slots — Honest Blueprint Schematics */}
            <div className={css.modulePlannedGrid}>
              {PLANNED_MODULES.map(mod => (
                <article key={mod.id} className={css.moduleBlueprintSlot}>
                  <div className={channelCss.cardHeader}>
                    <span className={css.catalogCode}>{mod.code}</span>
                    <span className={clsx(channelCss.badge, channelCss.badgeIdle)}>{mod.phase}</span>
                  </div>
                  <strong className={css.moduleBlueprintTitle}>{mod.title}</strong>
                  <p className={channelCss.cardDescription}>{mod.description}</p>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

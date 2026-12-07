import { useEffect, useMemo, useRef, useState } from 'react'
import type { MemorySubTabId, XingyaoTabId } from './space-store.ts'

export interface SettingsSearchTarget {
  readonly id: string
  readonly title: string
  readonly section: string
  readonly description: string
  readonly keywords: readonly string[]
  readonly tab: XingyaoTabId
  readonly memorySubTab?: MemorySubTabId
  readonly channelEntry?: 'overview' | 'snowluma'
  readonly anchorId?: string
}

const SETTINGS_CATALOG: readonly SettingsSearchTarget[] = [
  {
    id: 'hedging',
    title: '极速对冲快回与备用线路',
    section: '通信 · 模型与工作区',
    description: '开启 QQ 多线路对冲竞速、触发等待秒数与有序备用线路',
    keywords: ['竞速', '对冲', '备用', '线路', '假死', '超时', 'hedging', 'fallback', 'race'],
    tab: 'channels',
    channelEntry: 'overview',
  },
  {
    id: 'group-activity',
    title: '群聊接话活跃度与唤醒词',
    section: '通信 · 聊天气质与群聊',
    description: '调节主动接话概率（潜水/适度/活跃）、唤醒词、冷却与每日上限',
    keywords: ['群聊', '活跃度', '接话', '插嘴', '唤醒词', '冷却', '潜水', 'group', 'activity', 'wake'],
    tab: 'channels',
    channelEntry: 'overview',
  },
  {
    id: 'casual-rewrite',
    title: '去百科腔 / 口语化自然重写',
    section: '通信 · 聊天气质与群聊',
    description: '自动把 QQ 里的长篇说教、标题和分点列表改写成自然口语',
    keywords: ['百科腔', '去百科', '口语', '重写', 'ai味', '说教', 'rewrite', 'casual'],
    tab: 'channels',
    channelEntry: 'overview',
  },
  {
    id: 'qq-access',
    title: 'QQ 好友/群白名单与私聊权限',
    section: '通信 · 好友与权限',
    description: '管理允许私聊的 QQ 好友、允许入群的白名单群号与看图开关',
    keywords: ['白名单', '好友', '群号', '权限', '私聊', '看图', 'allowlist', 'acl', 'vision'],
    tab: 'channels',
    channelEntry: 'overview',
  },
  {
    id: 'qq-connection',
    title: 'OneBot 连接端口与 Token 鉴权',
    section: '通信 · 连接与鉴权',
    description: '配置 OneBot 11 反向 WebSocket 地址、端口、Self-ID 与 Access Token',
    keywords: ['onebot', 'token', '端口', 'port', 'websocket', '鉴权', 'selfid', '连接'],
    tab: 'channels',
    channelEntry: 'overview',
  },
  {
    id: 'protocol-bridge',
    title: 'SnowLuma 协议端管理与启动',
    section: '通信 · 协议端管理',
    description: '配置协议端路径、脱离 Core 独立存活与一键启停',
    keywords: ['snowluma', '协议端', '协议桥', 'napcat', 'bridge', '启动'],
    tab: 'channels',
    channelEntry: 'snowluma',
  },
  {
    id: 'session-routes',
    title: '分会话人格与多备用模型排序',
    section: '主体档案 · 分会话路由',
    description: '为桌面、QQ 私聊/群聊单独指定人格、主模型与有序备用模型列表',
    keywords: ['分会话', '分流', '路由', '备用模型', '排序', '人格分类', 'route', 'session', 'fallback'],
    tab: 'identity',
    anchorId: 'persona-sec-routes',
  },
  {
    id: 'persona-presets',
    title: '人格档案与系统提示词预设',
    section: '主体档案 · 人格库',
    description: '新建、切换与编辑星瑶的系统提示词与性格设定',
    keywords: ['人格', '提示词', '人设', 'prompt', 'persona', 'identity', '性格'],
    tab: 'identity',
  },
  {
    id: 'memory-rag',
    title: '语义向量检索（RAG）与索引重建',
    section: '记忆库 · 整理与压缩设置',
    description: '配置 Voyage / 硅基流动 / Gemini 向量模型与批量重建向量索引',
    keywords: ['rag', '向量', '索引', '重建', 'voyage', 'embedding', '语义', '检索'],
    tab: 'memory',
    memorySubTab: 'settings',
  },
  {
    id: 'memory-compaction',
    title: '上下文压缩阈值与记忆自动整理',
    section: '记忆库 · 整理与压缩设置',
    description: '调整自动压缩触发比例、保留窗口与后台记忆提炼',
    keywords: ['压缩', '整理', '上下文', 'compaction', 'threshold', 'memory'],
    tab: 'memory',
    memorySubTab: 'settings',
  },
  {
    id: 'memory-vault',
    title: '统一记忆条目浏览与手动录入',
    section: '记忆库 · 记忆条目',
    description: '按作用域、类型和关键词检索、归档或新增长期记忆',
    keywords: ['记忆库', '长期记忆', '新增记忆', '归档', 'vault'],
    tab: 'memory',
    memorySubTab: 'vault',
  },
  {
    id: 'web-search',
    title: '第三方联网搜索 API 配置',
    section: '认知模块 · 联网检索',
    description: '配置 Tavily / 博查 / Brave / Serper / Exa / SearXNG 或自定义搜索接口',
    keywords: ['联网', '搜索', 'tavily', '博查', 'bocha', 'brave', 'serper', 'exa', 'searxng', 'web', 'search'],
    tab: 'modules',
  },
  {
    id: 'functional-modules',
    title: '磁吸功能模块看板与插件开关',
    section: '认知模块 · 模块看板',
    description: '按磁盘占用查看所有模块体积、实时状态并一键启停或拖拽排序',
    keywords: ['模块', '插件', '开关', '磁吸', '磁贴', '占用', 'module', 'plugin', 'tile'],
    tab: 'modules',
  },
  {
    id: 'meme-packs',
    title: '表情包图库与防刷屏冷却',
    section: '表情包',
    description: '管理 AstrBot 表情包图库目录、触发概率、单聊冷却与热扫描',
    keywords: ['表情包', '图包', '贴纸', 'meme', 'sticker', '刷屏'],
    tab: 'memes',
  },
  {
    id: 'relations',
    title: '关系绑定与主人身份识别',
    section: '关系',
    description: '绑定 QQ 主人账号与好友/群关系角色，保障私密记忆隔离',
    keywords: ['关系', '主人', 'owner', '绑定', 'relation'],
    tab: 'relations',
  },
  {
    id: 'diagnostics-logs',
    title: '实时运行日志、API 测速与 Token 统计',
    section: '诊断与日志',
    description: '查看分级实时日志、测试模型 API 延迟（可配超时）与追踪 QQ 消息路由',
    keywords: ['日志', '诊断', '延迟', '测速', 'token', '报错', '追踪', 'log', 'ping', 'diagnostics'],
    tab: 'diagnostics',
  },
]

export interface SettingsSearchBarProps {
  onSelect: (target: SettingsSearchTarget) => void
}

/**
 * Compact Ctrl+K / click-to-search jump bar for all Hoshiori settings & panels.
 */
export function SettingsSearchBar({ onSelect }: SettingsSearchBarProps) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const matches = useMemo(() => {
    const clean = query.trim().toLowerCase()
    if (clean.length === 0) return SETTINGS_CATALOG.slice(0, 8)
    const tokens = clean.split(/\s+/u).filter(Boolean)
    return SETTINGS_CATALOG.filter((item) => {
      const haystack = `${item.title} ${item.section} ${item.description} ${item.keywords.join(' ')}`.toLowerCase()
      return tokens.every(token => haystack.includes(token))
    })
  }, [query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(true)
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [])

  const pick = (target: SettingsSearchTarget): void => {
    onSelect(target)
    setOpen(false)
    setQuery('')
    if (target.anchorId !== undefined) {
      window.setTimeout(() => {
        const el = document.getElementById(target.anchorId as string)
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 80)
    }
  }

  return (
    <div ref={containerRef} style={{ position: 'relative', minWidth: '180px', maxWidth: '260px' }}>
      <input
        ref={inputRef}
        type="search"
        value={query}
        placeholder="搜索设置… (Ctrl+K)"
        aria-label="全局设置搜索"
        onFocus={() => { setOpen(true) }}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false)
            inputRef.current?.blur()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActiveIndex(i => (matches.length === 0 ? 0 : (i + 1) % matches.length))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActiveIndex(i => (matches.length === 0 ? 0 : (i - 1 + matches.length) % matches.length))
          } else if (e.key === 'Enter' && matches[activeIndex] !== undefined) {
            e.preventDefault()
            pick(matches[activeIndex])
          }
        }}
        style={{
          width: '100%',
          height: '32px',
          padding: '0 10px',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle, rgba(120, 120, 150, 0.28))',
          background: 'var(--bg-surface, rgba(127, 127, 155, 0.08))',
          color: 'inherit',
          fontSize: '12.5px',
          outline: 'none',
        }}
      />
      {open && (
        <div
          role="listbox"
          aria-label="设置搜索结果"
          style={{
            position: 'absolute',
            top: '38px',
            right: 0,
            width: '340px',
            maxHeight: '360px',
            overflowY: 'auto',
            borderRadius: '10px',
            border: '1px solid var(--border-subtle, rgba(120, 120, 150, 0.3))',
            background: 'var(--bg-elevated, var(--bg-surface, #1d1b2b))',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.22)',
            zIndex: 60,
            padding: '6px',
          }}
        >
          {matches.length === 0
            ? (
              <div style={{ padding: '12px', fontSize: '12.5px', opacity: 0.72 }}>
                没有找到匹配的设置项，试试「竞速」「联网」「RAG」「表情包」或「活跃度」。
              </div>
            )
            : matches.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                onMouseEnter={() => { setActiveIndex(idx) }}
                onClick={() => { pick(item) }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: '2px',
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: 'pointer',
                  background: idx === activeIndex ? 'rgba(118, 96, 212, 0.16)' : 'transparent',
                  color: 'inherit',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                  <span style={{ fontWeight: 600, fontSize: '13px' }}>{item.title}</span>
                  <span style={{ fontSize: '11px', opacity: 0.68, whiteSpace: 'nowrap' }}>{item.section}</span>
                </div>
                <span style={{ fontSize: '11.5px', opacity: 0.75 }}>{item.description}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

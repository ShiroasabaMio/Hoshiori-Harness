/**
 * Navigation schema, search catalog, and reactive snapshot types for
 * the Hoshiori SSS+ Unified Control Center.
 */
import type { ControlCenterIconName } from './ControlCenterIcons.tsx'

/** Primary flat pages in the Unified Control Center. */
export type ControlCenterPageId =
  | 'home'
  | 'appearance'
  | 'models'
  | 'persona'
  | 'memory'
  | 'qq'
  | 'modules'
  | 'diagnostics'

/** One-click smart scene presets on the Home hero banner. */
export type ControlCenterSceneId = 'companion' | 'focus' | 'silent'

/** Single navigation item in the left rail. */
export interface ControlCenterNavItem {
  readonly id: ControlCenterPageId
  readonly code: string
  readonly label: string
  readonly color: string
  readonly icon: ControlCenterIconName
}

/** Grouped flat navigation section. */
export interface ControlCenterNavGroup {
  readonly label: string
  readonly items: readonly ControlCenterNavItem[]
}

/** Searchable jump target for the Ctrl+K command bar. */
export interface ControlCenterSearchItem {
  readonly title: string
  readonly section: string
  readonly page: ControlCenterPageId
  readonly cardId: string
  readonly keywords: string
}

/** Provider row displayed in Models & Routing. */
export interface ControlCenterProviderRow {
  readonly id: string
  readonly name: string
  readonly subtitle: string
  readonly latencyMs: number
  readonly color: string
}

/** Live runtime log entry displayed in Diagnostics & System. */
export interface ControlCenterLogItem {
  readonly time: string
  readonly level: 'INFO' | 'WARN' | 'ERROR'
  readonly source: string
  readonly message: string
}

/** Persona card displayed in Persona & Relations. */
export interface ControlCenterPersonaCard {
  readonly id: string
  readonly title: string
  readonly tag: string
  readonly color: string
  readonly description: string
}

/** Grouped flat navigation mirroring the SSS+ Preview. */
export const CONTROL_CENTER_NAV_GROUPS: readonly ControlCenterNavGroup[] = [
  {
    label: 'OVERVIEW',
    items: [
      { id: 'home', code: '00', label: '总览主页', color: 'var(--ho-red)', icon: 'home' },
      { id: 'appearance', code: '01', label: '外观与交互', color: 'var(--ho-iris)', icon: 'palette' },
    ],
  },
  {
    label: 'COMPANION CORE',
    items: [
      { id: 'models', code: '02', label: '模型与线路', color: 'var(--ho-foil)', icon: 'cpu' },
      { id: 'persona', code: '03', label: '人格与关系', color: 'var(--ho-danger)', icon: 'heart' },
      { id: 'memory', code: '04', label: '记忆与知识', color: 'var(--ho-foil)', icon: 'brain' },
      { id: 'qq', code: '05', label: 'QQ 通信渠道', color: 'var(--ho-teal)', icon: 'chat' },
    ],
  },
  {
    label: 'EXTENSIONS & OPS',
    items: [
      { id: 'modules', code: '06', label: '能力与插件', color: 'var(--ho-status)', icon: 'grid' },
      { id: 'diagnostics', code: '07', label: '诊断与系统', color: 'var(--ho-warn)', icon: 'pulse' },
    ],
  },
]

/** Flattened navigation lookup table. */
export const ALL_CONTROL_CENTER_NAV: readonly ControlCenterNavItem[] =
  CONTROL_CENTER_NAV_GROUPS.flatMap(group => group.items)

/** Global search catalog covering every Control Center capability. */
export const CONTROL_CENTER_SEARCH_CATALOG: readonly ControlCenterSearchItem[] = [
  { title: '群聊接话活跃度与节奏', section: '05 · QQ 通信渠道', page: 'qq', cardId: 'card-group-rhythm', keywords: '群聊 活跃度 潜水 冷却 插嘴 group rhythm' },
  { title: '去百科腔 / 口语化自然重写', section: '05 · QQ 通信渠道', page: 'qq', cardId: 'card-rewrite', keywords: '口语 百科腔 重写 rewrite' },
  { title: 'QQ 好友白名单与看图开关', section: '05 · QQ 通信渠道', page: 'qq', cardId: 'card-acl', keywords: '白名单 好友 权限 看图 acl vision' },
  { title: '上下文能量槽与压缩触发线', section: '04 · 记忆与知识', page: 'memory', cardId: 'card-context-budget', keywords: '压缩 阈值 保留 token 上下文 compaction' },
  { title: '海马体后台整理与向量 RAG', section: '04 · 记忆与知识', page: 'memory', cardId: 'card-hippocampus', keywords: '海马体 整理 rag 向量 voyage embedding' },
  { title: '极速对冲快回与模拟竞速', section: '02 · 模型与线路', page: 'models', cardId: 'card-hedge', keywords: '对冲 竞速 备用 超时 线路 hedging fallback' },
  { title: '模型服务商测速与路由链', section: '02 · 模型与线路', page: 'models', cardId: 'card-providers', keywords: '测速 延迟 api key deepseek gemini 路由 分流 分会话 models' },
  { title: '星光双主题与气泡实时预览', section: '01 · 外观与交互', page: 'appearance', cardId: 'card-theme', keywords: '主题 深色 浅色 外观 字号 语言 theme font' },
  { title: '人格预设与主人身份绑定', section: '03 · 人格与关系', page: 'persona', cardId: 'card-persona', keywords: '人格 提示词 主人 关系 persona owner' },
  { title: '第三方联网搜索 API 与表情包', section: '06 · 能力与插件', page: 'modules', cardId: 'card-search', keywords: '联网 搜索 tavily 博查 brave 表情包 meme search' },
  { title: '实时运行日志与 Token 构成', section: '07 · 诊断与系统', page: 'diagnostics', cardId: 'card-logs', keywords: '日志 报错 诊断 token 备份 diagnostics logs' },
]

/** Default fallback logs shown before live telemetry arrives. */
export const DEFAULT_CONTROL_CENTER_LOGS: readonly ControlCenterLogItem[] = [
  { time: '18:40:12', level: 'INFO', source: 'onebot', message: 'WebSocket 心跳正常，当前在线好友白名单就绪' },
  { time: '18:40:18', level: 'INFO', source: 'memory-rag', message: 'Voyage 语义检索索引状态健康' },
  { time: '18:40:31', level: 'WARN', source: 'hedge', message: '主线首字响应较慢时将按设定秒数自动并发切入备用线路' },
]

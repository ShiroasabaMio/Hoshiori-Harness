/** Standalone Hoshiori product dictionaries for Xingyao Space and Communication Channels. */
import { spaceEn, spaceZh } from './xingyao/space-copy.ts'

const scheduleSummaryZh = {
  'schedule.summary.panel': '定时任务',
  'schedule.summary.nextRun': '下次执行',
  'schedule.summary.emptyActive': '暂无开启中的定时任务',
  'schedule.summary.loading': '正在读取定时任务…',
  'schedule.summary.error': '读取定时任务失败',
  'schedule.summary.retry': '重试',
  'schedule.summary.openDetail': '查看任务',
  'schedule.summary.create': '新建定时任务',
  'schedule.summary.active': '已开启',
  'schedule.summary.timeLocale': 'zh-CN',
} as const

const scheduleSummaryEn = {
  'schedule.summary.panel': 'Scheduled tasks',
  'schedule.summary.nextRun': 'Next run',
  'schedule.summary.emptyActive': 'No active scheduled tasks',
  'schedule.summary.loading': 'Loading scheduled tasks…',
  'schedule.summary.error': 'Failed to load scheduled tasks',
  'schedule.summary.retry': 'Retry',
  'schedule.summary.openDetail': 'View tasks',
  'schedule.summary.create': 'New scheduled task',
  'schedule.summary.active': 'Active',
  'schedule.summary.timeLocale': 'en-US',
} as const

/** Simplified Chinese dictionary (key-set source of truth). */
export const zh = {
  ...spaceZh,
  ...scheduleSummaryZh,
  'channels.nav': '通信渠道',
  'xingyao.nav': '星瑶空间',
  'settings.nav': '设置中心',
} satisfies Record<string, string>

/** Hoshiori locale key union. */
export type HoshioriKey = keyof typeof zh

/** English dictionary, checked complete against zh. */
export const en = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Communication Channels',
  'xingyao.nav': 'Xingyao Space',
  'settings.nav': 'Settings Center',
} satisfies Record<HoshioriKey, string>

/** Japanese dictionary. */
export const ja = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': '通信チャネル',
  'xingyao.nav': '星瑶スペース',
  'settings.nav': '設定センター',
} satisfies Record<HoshioriKey, string>

/** Spanish dictionary. */
export const es = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Communication Channels',
  'xingyao.nav': 'Xingyao Space',
  'settings.nav': 'Centro de configuración',
} satisfies Record<HoshioriKey, string>

/** French dictionary. */
export const fr = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Canaux de communication',
  'xingyao.nav': 'Espace Xingyao',
  'settings.nav': 'Centre des paramètres',
} satisfies Record<HoshioriKey, string>

/** German dictionary. */
export const de = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Kommunikationskanäle',
  'xingyao.nav': 'Xingyao-Bereich',
  'settings.nav': 'Einstellungszentrum',
} satisfies Record<HoshioriKey, string>

/** Russian dictionary. */
export const ru = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Каналы связи',
  'xingyao.nav': 'Пространство Xingyao',
  'settings.nav': 'Центр настроек',
} satisfies Record<HoshioriKey, string>

/** Portuguese dictionary. */
export const pt = {
  ...spaceEn,
  ...scheduleSummaryEn,
  'channels.nav': 'Canais de comunicação',
  'xingyao.nav': 'Espaço Xingyao',
  'settings.nav': 'Centro de configurações',
} satisfies Record<HoshioriKey, string>

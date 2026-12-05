/** Standalone Hoshiori product dictionaries for Xingyao Space and Communication Channels. */
import { spaceEn, spaceZh } from './xingyao/space-copy.ts'

/** Simplified Chinese dictionary (key-set source of truth). */
export const zh = {
  ...spaceZh,
  'channels.nav': '通信渠道',
  'xingyao.nav': '星瑶空间',
} satisfies Record<string, string>

/** Hoshiori locale key union. */
export type HoshioriKey = keyof typeof zh

/** English dictionary, checked complete against zh. */
export const en = {
  ...spaceEn,
  'channels.nav': 'Communication Channels',
  'xingyao.nav': 'Xingyao Space',
} satisfies Record<HoshioriKey, string>

/** Japanese dictionary. */
export const ja = {
  ...spaceEn,
  'channels.nav': '通信チャネル',
  'xingyao.nav': '星瑶スペース',
} satisfies Record<HoshioriKey, string>

/** Spanish dictionary. */
export const es = {
  ...spaceEn,
  'channels.nav': 'Communication Channels',
  'xingyao.nav': 'Xingyao Space',
} satisfies Record<HoshioriKey, string>

/** French dictionary. */
export const fr = {
  ...spaceEn,
  'channels.nav': 'Canaux de communication',
  'xingyao.nav': 'Espace Xingyao',
} satisfies Record<HoshioriKey, string>

/** German dictionary. */
export const de = {
  ...spaceEn,
  'channels.nav': 'Kommunikationskanäle',
  'xingyao.nav': 'Xingyao-Bereich',
} satisfies Record<HoshioriKey, string>

/** Russian dictionary. */
export const ru = {
  ...spaceEn,
  'channels.nav': 'Каналы связи',
  'xingyao.nav': 'Пространство Xingyao',
} satisfies Record<HoshioriKey, string>

/** Portuguese dictionary. */
export const pt = {
  ...spaceEn,
  'channels.nav': 'Canais de comunicação',
  'xingyao.nav': 'Espaço Xingyao',
} satisfies Record<HoshioriKey, string>

import type { ChatRef } from '@deepseek-ai/cordis-plugin-im-core'
import type { ImSourceConfig } from '@deepseek-ai/dsh-im'
import { accountId, type OneBotConfig, type SourceKind } from './config.ts'
import { allowed } from './protocol.ts'

interface ChatIdentity { userId?: string; groupId?: string }
interface Destination {
  action: string
  params: Record<string, number | string>
}
interface SourceRoute {
  /** Derive IM admission from the adapter policy. Empty allowlists register no IM rule. */
  admission(bot: string, policy: OneBotConfig['sources'][SourceKind]): ImSourceConfig | undefined
  /** Parse the adapter's typed chat identity for storage and reply routing. */
  identity(chat: ChatRef): ChatIdentity | undefined
  /** An explicit destination, with all required platform IDs. */
  destination(identity: ChatIdentity): Destination | undefined
}

/** Registered end-to-end routes. Other source types can add a route without changing the adapter or IM host. */
export const sourceRoutes: Readonly<Partial<Record<SourceKind, SourceRoute>>> = {
  friend: {
    admission(bot, policy) {
      if (!policy.enabled || !policy.allowUserIds.length) return
      return {
        id: policy.imSourceId, bot, users: policy.allowUserIds, chats: policy.allowUserIds.map(user => `friend:${user}`),
        writable: true, store: 'all',
      }
    },
    identity(chat) {
      if (chat.type !== 'direct' || !chat.id.startsWith('friend:')) return
      const userId = accountId(chat.id.slice('friend:'.length))
      return userId === undefined ? undefined : { userId }
    },
    destination({ userId }) {
      if (userId === undefined) return
      const number = Number(userId)
      return { action: 'send_private_msg', params: { user_id: Number.isSafeInteger(number) ? number : userId } }
    },
  },
  group: {
    admission(bot, policy) {
      if (!policy.enabled || !policy.allowGroupIds.length) return
      return {
        id: policy.imSourceId,
        bot,
        chats: policy.allowGroupIds.map(group => `group:${group}`),
        writable: true,
        store: 'all',
      }
    },
    identity(chat) {
      if (chat.type !== 'group' || !chat.id.startsWith('group:')) return
      const groupId = accountId(chat.id.slice('group:'.length))
      return groupId === undefined ? undefined : { groupId }
    },
    destination({ groupId }) {
      if (groupId === undefined) return
      const number = Number(groupId)
      return { action: 'send_group_msg', params: { group_id: Number.isSafeInteger(number) ? number : groupId } }
    },
  },
}

export function imSources(config: OneBotConfig, bot: string): ImSourceConfig[] {
  const rules: ImSourceConfig[] = []
  if (config.enabled === false) return rules
  for (const kind of Object.keys(config.sources) as SourceKind[]) {
    const rule = sourceRoutes[kind]?.admission(bot, config.sources[kind])
    if (rule !== undefined) rules.push(rule)
  }
  return rules
}

/** Resolve source permissions for a stored chat. When given a sender, enforce peer identity and inbound ACL. */
export function routeFor(config: OneBotConfig, chat: ChatRef, sender?: string) {
  if (config.enabled === false) return
  for (const kind of Object.keys(sourceRoutes) as SourceKind[]) {
    const route = sourceRoutes[kind]
    const identity = route?.identity(chat)
    if (!route || !identity) continue
    if (sender !== undefined && identity.userId !== undefined && identity.userId !== sender) continue
    const user = sender ?? identity.userId
    const policy = config.sources[kind]
    const authorized = user !== undefined ? allowed(config, kind, user, identity.groupId)
      : policy.enabled && identity.groupId !== undefined && policy.allowGroupIds.includes(identity.groupId)
    if (!authorized) continue
    return { policy, destination: route.destination(identity) }
  }
}

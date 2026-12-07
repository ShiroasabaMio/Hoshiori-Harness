import { useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { isValidQqId, type OneBotAccessControlConfig, type SupportedSources } from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface AccessControlPanelProps {
  accessControl: OneBotAccessControlConfig
  supportedSources: SupportedSources
  mutatingFriend: boolean
  disabled: boolean
  onAddFriend: (userId: string) => Promise<boolean>
  onRemoveFriend: (userId: string) => Promise<void>
  onChangeAccessControl: (patch: Partial<OneBotAccessControlConfig>) => void
}

/**
 * Message Access Control panel:
 * - Friend whitelist with add, remove, search, and explicit deny-all empty state.
 * - Message source toggles driven by backend `supportedSources`.
 */
export function AccessControlPanel({
  accessControl,
  supportedSources,
  mutatingFriend,
  disabled,
  onAddFriend,
  onRemoveFriend,
  onChangeAccessControl,
}: AccessControlPanelProps) {
  const [newUserId, setNewUserId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)

  const filteredFriends = useMemo(() => {
    const keyword = searchQuery.trim()
    if (keyword.length === 0) return accessControl.allowUserIds
    return accessControl.allowUserIds.filter(id => id.includes(keyword))
  }, [accessControl.allowUserIds, searchQuery])

  const handleAdd = async (): Promise<void> => {
    const trimmed = newUserId.trim()
    if (!isValidQqId(trimmed)) {
      setInputError('请输入有效的 QQ 用户 ID（无前导零的正整数，最多 20 位）。')
      return
    }
    if (accessControl.allowUserIds.includes(trimmed)) {
      setInputError('该 QQ 用户已在白名单中。')
      return
    }
    setInputError(null)
    const ok = await onAddFriend(trimmed)
    if (ok) setNewUserId('')
  }

  return (
    <section className={css.card} aria-label="消息访问控制">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>消息访问控制（Message Access Control）</h3>
          <p className={css.cardDescription}>
            白名单同时驱动 OneBot Adapter 与 IM Host 准入校验；增删会即时写入配置。
          </p>
        </div>
        <span className={clsx(css.badge, accessControl.allowUserIds.length > 0 ? css.badgeInfo : css.badgeWarn)}>
          <span className={css.badgeDot} aria-hidden="true" />
          <span>已允许 {accessControl.allowUserIds.length} 位好友</span>
        </span>
      </div>

      {/* Add & Search Friends */}
      <div className={css.formGrid}>
        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-add-friend">添加白名单 QQ 用户 ID</label>
          <div className={css.inputRow}>
            <input
              id="ho-onebot-add-friend"
              type="text"
              inputMode="numeric"
              className={clsx(css.input, css.mono, inputError && css.inputError)}
              value={newUserId}
              placeholder="输入好友 QQ 号"
              disabled={disabled || mutatingFriend}
              onChange={(event) => {
                setNewUserId(event.target.value)
                if (inputError !== null) setInputError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void handleAdd()
                }
              }}
            />
            <button
              type="button"
              className={css.buttonPrimary}
              disabled={disabled || mutatingFriend || newUserId.trim().length === 0}
              onClick={() => { void handleAdd() }}
            >
              <IconPlusOutlineRegular size={14} />
              <span>添加</span>
            </button>
          </div>
          {inputError !== null && <p className={css.fieldError}>{inputError}</p>}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-search-friend">搜索已允许好友</label>
          <div className={css.inputRow}>
            <input
              id="ho-onebot-search-friend"
              type="search"
              className={clsx(css.input, css.mono)}
              value={searchQuery}
              placeholder="按 QQ 号筛选…"
              disabled={accessControl.allowUserIds.length === 0}
              onChange={(event) => { setSearchQuery(event.target.value) }}
            />
            <span className={css.iconButton} aria-hidden="true">
              <IconSearchOutlineRegular size={15} />
            </span>
          </div>
        </div>
      </div>

      {/* Whitelist Chips or Explicit Empty Deny State */}
      {accessControl.allowUserIds.length === 0 ? (
        <div className={clsx(css.banner, css.bannerWarn)} role="status" data-empty-whitelist="true">
          <span>当前好友白名单为空：默认拒绝所有 QQ 好友消息接入。请至少添加一位受信任的好友 QQ 号。</span>
        </div>
      ) : filteredFriends.length === 0 ? (
        <p className={css.fieldHint}>没有匹配 “{searchQuery}” 的白名单用户。</p>
      ) : (
        <div className={css.friendList} role="list" aria-label="好友白名单列表">
          {filteredFriends.map(userId => (
            <span key={userId} className={css.friendChip} role="listitem">
              <span>{userId}</span>
              <button
                type="button"
                className={css.friendRemove}
                aria-label={`移除好友 ${userId}`}
                disabled={disabled || mutatingFriend}
                onClick={() => { void onRemoveFriend(userId) }}
              >
                <IconCloseOutlineRegular size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className={css.divider} />

      {/* Message Source Toggles */}
      <div className={css.toggleList}>
        <div className={css.toggleRow}>
          <div className={css.toggleInfo}>
            <span className={css.toggleTitle}>好友私聊</span>
            <span className={css.toggleDesc}>当前支持。仅响应上方好友白名单中用户的私聊消息。</span>
          </div>
          <Switch
            checked={accessControl.privateMessageEnabled}
            disabled={disabled || !supportedSources.privateMessage}
            label="允许好友私聊"
            onChange={(checked) => { onChangeAccessControl({ privateMessageEnabled: checked }) }}
          />
        </div>

        <div className={clsx(css.toggleRow, !supportedSources.groupMessage && css.toggleRowDisabled)}>
          <div className={css.toggleInfo}>
            <span className={css.toggleTitle}>
              <span>群聊</span>
              {!supportedSources.groupMessage && (
                <span className={clsx(css.badge, css.badgeIdle)}>当前构建暂未开放</span>
              )}
            </span>
            <span className={css.toggleDesc}>
              {supportedSources.groupMessage ? '启用后接收群白名单内的消息，使用群聊设置控制回复条件。' : '当前配置未提供群聊路由。'}
            </span>
          </div>
          <Switch
            checked={supportedSources.groupMessage ? accessControl.groupMessageEnabled : false}
            disabled={disabled || !supportedSources.groupMessage}
            label={supportedSources.groupMessage ? '允许群聊' : '允许群聊（当前构建暂未开放）'}
            onChange={(checked) => { onChangeAccessControl({ groupMessageEnabled: checked }) }}
          />
        </div>

        <div className={clsx(css.toggleRow, !supportedSources.groupTemporaryMessage && css.toggleRowDisabled)}>
          <div className={css.toggleInfo}>
            <span className={css.toggleTitle}>
              <span>群临时会话</span>
              {!supportedSources.groupTemporaryMessage && (
                <span className={clsx(css.badge, css.badgeIdle)}>当前构建暂未开放</span>
              )}
            </span>
            <span className={css.toggleDesc}>
              当前构建暂未实现完整群临时会话路由；后续随后端能力扩展后即可启用，并非永久限制。
            </span>
          </div>
          <Switch
            checked={supportedSources.groupTemporaryMessage ? accessControl.groupTemporaryMessageEnabled : false}
            disabled={disabled || !supportedSources.groupTemporaryMessage}
            label="允许群临时会话（当前构建暂未开放）"
            onChange={(checked) => { onChangeAccessControl({ groupTemporaryMessageEnabled: checked }) }}
          />
        </div>
      </div>
    </section>
  )
}

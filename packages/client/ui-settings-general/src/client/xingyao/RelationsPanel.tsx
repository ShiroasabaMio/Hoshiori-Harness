import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  XingyaoChannel,
  XingyaoRelation,
  XingyaoRelationInput,
  XingyaoRole,
} from './xingyao-api.ts'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'
import type { SettingsKey } from '../locales.ts'

export interface RelationsPanelProps extends PropsLocale<'settings'> {
  relations: readonly XingyaoRelation[]
  onebotFriends: readonly string[]
  onebotSelfId: string | null
  saving: boolean
  onBindRelation: (input: XingyaoRelationInput) => Promise<boolean>
}

const ROLE_LABELS: Record<XingyaoRole, string> = {
  owner: '主人 (owner)',
  friend: '好友 (friend)',
  guest: '访客 (guest)',
}

const CHANNEL_LABELS: Record<XingyaoChannel, SettingsKey> = {
  web: 'space.channelLocal',
  onebot11: 'space.channelQQ',
  schedule: 'space.channelSchedule',
  internal: 'space.channelInternal',
}

/**
 * Cross-channel Relations management panel.
 * Groups bindings by `relationId` and supports binding OneBot friends into unified identities.
 */
export function RelationsPanel({
  t,
  relations,
  onebotFriends,
  onebotSelfId,
  saving,
  onBindRelation,
}: RelationsPanelProps) {
  const [channel, setChannel] = useState<XingyaoChannel>('onebot11')
  const [accountId, setAccountId] = useState(onebotSelfId ?? '')
  const [externalUserId, setExternalUserId] = useState('')
  const [relationId, setRelationId] = useState('owner-primary')
  const [role, setRole] = useState<XingyaoRole>('friend')
  const [displayName, setDisplayName] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const grouped = useMemo(() => {
    const map = new Map<string, XingyaoRelation[]>()
    for (const rel of relations) {
      const list = map.get(rel.relationId) ?? []
      list.push(rel)
      map.set(rel.relationId, list)
    }
    return [...map.entries()]
  }, [relations])

  const handleSubmit = async (): Promise<void> => {
    const payload: XingyaoRelationInput = {
      channel,
      accountId: accountId.trim(),
      externalUserId: externalUserId.trim(),
      relationId: relationId.trim(),
      role,
      displayName: displayName.trim(),
    }
    if (!payload.accountId || !payload.externalUserId || !payload.relationId || !payload.displayName) {
      setFormError('渠道账号、外部用户 ID、统一关系 ID 与称呼均不能为空。')
      return
    }
    setFormError(null)
    const ok = await onBindRelation(payload)
    if (ok) {
      setExternalUserId('')
      setDisplayName('')
    }
  }

  return (
    <div className={css.relationsWorkspace}>
      {/* Grouped Relations */}
      <section className={clsx(channelCss.card, css.relationsSection)} aria-label="已绑定的跨渠道关系">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <h3 className={channelCss.cardTitle}>跨渠道统一关系（共 {relations.length} 条绑定）</h3>
            <p className={channelCss.cardDescription}>
              {t('space.relationGuide')}
            </p>
          </div>
        </div>

        {grouped.length === 0 ? (
          <p className={channelCss.fieldHint}>暂无关系绑定。</p>
        ) : (
          grouped.map(([groupId, items]) => (
            <div key={groupId} className={css.relationGroup}>
              <div className={channelCss.cardHeader}>
                <div className={channelCss.badgeRow}>
                  <strong className={clsx(channelCss.cardTitle, channelCss.mono)}>{groupId}</strong>
                  {items[0] && (
                    <span className={clsx(
                      channelCss.badge,
                      items[0].role === 'owner' ? channelCss.badgeInfo : channelCss.badgeSuccess,
                    )}>
                      <span className={channelCss.badgeDot} aria-hidden="true" />
                      <span>{ROLE_LABELS[items[0].role]}</span>
                    </span>
                  )}
                </div>
                <span className={channelCss.fieldHint}>{items.length} 个渠道身份</span>
              </div>

              {items.map(item => (
                <div
                  key={`${item.channel}:${item.accountId}:${item.externalUserId}`}
                  className={css.relationRow}
                >
                  <div className={channelCss.cardTitleGroup}>
                    <span className={channelCss.toggleTitle}>
                      <span>{item.displayName}</span>
                      <span className={clsx(channelCss.badge, channelCss.badgeIdle)}>{t(CHANNEL_LABELS[item.channel])}</span>
                    </span>
                    <span className={clsx(channelCss.fieldHint, channelCss.mono)}>
                      account: {item.accountId} · user: {item.externalUserId}
                    </span>
                  </div>
                  <div className={channelCss.badgeRow}>
                    <span className={css.charCount}>互动 {item.interactionCount} 次</span>
                    <span className={channelCss.fieldHint}>
                      {item.lastSeenAt ? new Date(item.lastSeenAt).toLocaleString() : '尚未互动'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </section>

      {/* Bind / Update Relation Form */}
      <section className={clsx(channelCss.card, css.relationsSection)} aria-label="新增或更新跨渠道关系绑定">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <h3 className={channelCss.cardTitle}>新增 / 更新身份绑定</h3>
            <p className={channelCss.cardDescription}>
              可直接选择 OneBot 白名单中的 QQ 好友快速填入，或手动绑定其他渠道身份。
            </p>
          </div>
        </div>

        {onebotFriends.length > 0 && (
          <div className={channelCss.field}>
            <span className={channelCss.label}>快捷填入 OneBot 11 白名单好友</span>
            <div className={channelCss.friendList}>
              {onebotFriends.map(qq => (
                <button
                  key={qq}
                  type="button"
                  className={channelCss.buttonSecondary}
                  onClick={() => {
                    setChannel('onebot11')
                    if (onebotSelfId) setAccountId(onebotSelfId)
                    setExternalUserId(qq)
                    setRelationId(`friend-${qq}`)
                    setRole('friend')
                    if (displayName.length === 0) setDisplayName(`QQ好友 ${qq}`)
                  }}
                >
                  QQ {qq}
                </button>
              ))}
            </div>
          </div>
        )}

        {formError !== null && (
          <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
            <span>{formError}</span>
          </div>
        )}

        <div className={channelCss.formGrid}>
          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-channel">来源渠道</label>
            <select
              id="xy-rel-channel"
              className={channelCss.select}
              value={channel}
              disabled={saving}
              onChange={(event) => { setChannel(event.target.value as XingyaoChannel) }}
            >
              <option value="onebot11">{t(CHANNEL_LABELS.onebot11)}</option>
              <option value="web">{t(CHANNEL_LABELS.web)}</option>
              <option value="schedule">{t(CHANNEL_LABELS.schedule)}</option>
              <option value="internal">{t(CHANNEL_LABELS.internal)}</option>
            </select>
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-role">角色权限</label>
            <select
              id="xy-rel-role"
              className={channelCss.select}
              value={role}
              disabled={saving}
              onChange={(event) => { setRole(event.target.value as XingyaoRole) }}
            >
              <option value="owner">主人 (owner)</option>
              <option value="friend">好友 (friend)</option>
              <option value="guest">访客 (guest)</option>
            </select>
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-account">渠道账号（accountId）</label>
            <input
              id="xy-rel-account"
              type="text"
              className={clsx(channelCss.input, channelCss.mono)}
              value={accountId}
              placeholder={t('space.relationAccountHint')}
              disabled={saving}
              onChange={(event) => { setAccountId(event.target.value) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-user">外部用户 ID（externalUserId）</label>
            <input
              id="xy-rel-user"
              type="text"
              className={clsx(channelCss.input, channelCss.mono)}
              value={externalUserId}
              placeholder={t('space.relationUserHint')}
              disabled={saving}
              onChange={(event) => { setExternalUserId(event.target.value) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-id">统一关系 ID（relationId）</label>
            <input
              id="xy-rel-id"
              type="text"
              className={clsx(channelCss.input, channelCss.mono)}
              value={relationId}
              placeholder="例如 owner-primary"
              disabled={saving}
              onChange={(event) => { setRelationId(event.target.value) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-rel-name">显示称呼（displayName）</label>
            <input
              id="xy-rel-name"
              type="text"
              className={channelCss.input}
              value={displayName}
              placeholder={t('space.relationNameHint')}
              disabled={saving}
              onChange={(event) => { setDisplayName(event.target.value) }}
            />
          </div>
        </div>

        <div className={channelCss.saveActions}>
          <button
            type="button"
            className={channelCss.buttonPrimary}
            disabled={saving}
            onClick={() => { void handleSubmit() }}
          >
            <IconPlusOutlineRegular size={14} />
            <span>{saving ? '绑定中…' : '保存关系绑定'}</span>
          </button>
        </div>
      </section>
    </div>
  )
}

import { useState } from 'react'
import clsx from 'clsx'
import {
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconTrashOutlineRegular,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  MemoryKind,
  MemoryScope,
  XingyaoMemory,
  XingyaoMemoryInput,
  XingyaoMemoryQuery,
} from './xingyao-api.ts'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface MemoryVaultPanelProps {
  memories: readonly XingyaoMemory[]
  loading: boolean
  saving: boolean
  relationIds: readonly string[]
  query: XingyaoMemoryQuery
  onChangeQuery: (next: XingyaoMemoryQuery) => void
  onRefresh: () => void
  onSaveMemory: (input: XingyaoMemoryInput) => Promise<boolean>
  onDeleteMemory: (id: string) => Promise<void>
}

const SCOPE_LABELS: Record<MemoryScope, string> = {
  owner: '主人私密 (owner)',
  global: '全局公开 (global)',
  relation: '指定关系 (relation)',
}

const KIND_LABELS: Record<MemoryKind, string> = {
  semantic: '长期事实 (semantic)',
  episodic: '近期经历 (episodic)',
  procedural: '习惯偏好 (procedural)',
}

function isObsidianMemory(memory: XingyaoMemory): boolean {
  return memory.id.startsWith('obsidian:')
}

function formatMemoryDisplay(raw: string): string {
  return raw
    .replaceAll(/\*\*(.*?)\*\*/g, '$1')
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/^\s*[-*]\s+/gm, '· ')
    .trim()
}

/**
 * Xingyao Memory & Obsidian Vault view.
 * Enforces audience privacy rules (`scope === 'relation'` requires `relationId`).
 */
export function MemoryVaultPanel({
  memories,
  loading,
  saving,
  relationIds,
  query,
  onChangeQuery,
  onRefresh,
  onSaveMemory,
  onDeleteMemory,
}: MemoryVaultPanelProps) {
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [scope, setScope] = useState<MemoryScope>('owner')
  const [kind, setKind] = useState<MemoryKind>('semantic')
  const [relationId, setRelationId] = useState<string>(relationIds[0] ?? '')
  const [content, setContent] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [importance, setImportance] = useState(0.75)
  const [formError, setFormError] = useState<string | null>(null)

  const resetForm = (): void => {
    setEditingId(undefined)
    setScope('owner')
    setKind('semantic')
    setRelationId(relationIds[0] ?? '')
    setContent('')
    setTagsText('')
    setImportance(0.75)
    setFormError(null)
  }

  const startEdit = (mem: XingyaoMemory): void => {
    setEditingId(mem.id)
    setScope(mem.scope)
    setKind(mem.kind)
    setRelationId(mem.relationId ?? '')
    setContent(mem.content)
    setTagsText(mem.tags.join(', '))
    setImportance(mem.importance)
    setFormError(null)
  }

  const handleSave = async (): Promise<void> => {
    const trimmed = content.trim()
    if (trimmed.length === 0) {
      setFormError('记忆内容不能为空。')
      return
    }
    if (scope === 'relation' && relationId.trim().length === 0) {
      setFormError('当作用域为 relation 时，必须指定关系 ID（relationId）。')
      return
    }
    setFormError(null)
    const tags = tagsText
      .split(/[,，]/)
      .map(s => s.trim())
      .filter(s => s.length > 0)
    const ok = await onSaveMemory({
      ...(editingId !== undefined ? { id: editingId } : {}),
      kind,
      scope,
      relationId: scope === 'relation' ? relationId.trim() : null,
      content: trimmed,
      tags,
      importance,
      sourceChannel: 'manual',
    })
    if (ok) resetForm()
  }

  const obsidianCount = memories.filter(isObsidianMemory).length

  return (
    <div className={css.memoryVaultShell}>
      {/* Privacy & Obsidian Sync Notice — Clean Inline Code Chips */}
      <div className={css.privacyStrip} role="status">
        <span className={css.privacyLabel}>✦ 隐私隔离边界</span>
        <span className={css.privacyText}>
          <code className={css.inlineCode}>owner</code> 作用域记忆仅对主人可见，绝不会在{' '}
          <code className={css.inlineCode}>friend</code> / <code className={css.inlineCode}>guest</code> 对话中召回；
          主人的 <code className={css.inlineCode}>semantic</code> 与 <code className={css.inlineCode}>episodic</code>{' '}
          记忆保存后自动同步至 Obsidian 猫猫记忆库（当前含 <strong>{obsidianCount}</strong> 条 Obsidian 同步条目）。
        </span>
      </div>

      {/* Asymmetric 2-Column Workspace: Left Primary Memory Stream (62%) | Right Sticky Composer (38%) */}
      <div className={css.memorySplitGrid}>
        {/* Primary Column: Filter & Memory List (Immediately Visible Above the Fold) */}
        <section className={css.memoryStreamCol} aria-label="记忆列表与筛选">
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <h3 className={channelCss.cardTitle}>记忆库（共 {memories.length} 条）</h3>
              <p className={channelCss.cardDescription}>支持按作用域、类型、关键词和归档状态筛选。</p>
            </div>
            <button type="button" className={channelCss.buttonSecondary} disabled={loading} onClick={onRefresh}>
              <IconRefreshOutlineRegular size={14} />
              <span>{loading ? '刷新中…' : '刷新'}</span>
            </button>
          </div>

          <div className={css.filterRow}>
            <select
              aria-label="按作用域筛选"
              className={clsx(channelCss.select, css.filterControl)}
              value={query.scope ?? ''}
              onChange={(event) => {
                const val = event.target.value
                onChangeQuery({ ...query, scope: val.length > 0 ? val as MemoryScope : undefined })
              }}
            >
              <option value="">全部作用域</option>
              <option value="owner">owner（主人）</option>
              <option value="global">global（全局）</option>
              <option value="relation">relation（关系）</option>
            </select>

            <select
              aria-label="按类型筛选"
              className={clsx(channelCss.select, css.filterControl)}
              value={query.kind ?? ''}
              onChange={(event) => {
                const val = event.target.value
                onChangeQuery({ ...query, kind: val.length > 0 ? val as MemoryKind : undefined })
              }}
            >
              <option value="">全部类型</option>
              <option value="semantic">semantic（事实）</option>
              <option value="episodic">episodic（经历）</option>
              <option value="procedural">procedural（习惯）</option>
            </select>

            <input
              type="search"
              aria-label="搜索记忆关键词"
              className={clsx(channelCss.input, css.filterControl)}
              value={query.q ?? ''}
              placeholder="搜索关键词…"
              onChange={(event) => {
                const val = event.target.value
                onChangeQuery({ ...query, q: val.length > 0 ? val : undefined })
              }}
            />

            <div className={channelCss.badgeRow}>
              <span className={channelCss.fieldHint}>显示已归档</span>
              <Switch
                checked={query.includeArchived === true}
                label="显示已归档记忆"
                onChange={(checked) => { onChangeQuery({ ...query, includeArchived: checked }) }}
              />
            </div>
          </div>

          {memories.length === 0 ? (
            <p className={channelCss.fieldHint}>当前筛选条件下暂无记忆条目。</p>
          ) : (
            <div className={css.memoryList} role="list">
              {memories.map(mem => (
                <article key={mem.id} className={css.memoryItem} role="listitem">
                  <div className={channelCss.cardHeader}>
                    <div className={channelCss.badgeRow}>
                      <span className={clsx(
                        channelCss.badge,
                        mem.scope === 'owner' ? channelCss.badgeInfo : mem.scope === 'global' ? channelCss.badgeSuccess : channelCss.badgeWarn,
                      )}>
                        <span className={channelCss.badgeDot} aria-hidden="true" />
                        <span>{mem.scope}{mem.relationId ? ` · ${mem.relationId}` : ''}</span>
                      </span>
                      <span className={clsx(channelCss.badge, channelCss.badgeIdle)}>{mem.kind}</span>
                      {isObsidianMemory(mem) ? (
                        <span className={clsx(channelCss.badge, channelCss.badgeInfo)}>Obsidian 同步</span>
                      ) : (
                        <span className={clsx(channelCss.badge, channelCss.badgeIdle)}>来源：{mem.sourceChannel}</span>
                      )}
                      {mem.archived && (
                        <span className={clsx(channelCss.badge, channelCss.badgeWarn)}>已归档</span>
                      )}
                    </div>
                    <span className={css.charCount}>重要度 {mem.importance.toFixed(2)}</span>
                  </div>

                  <p className={css.memoryContent}>{formatMemoryDisplay(mem.content)}</p>

                  <div className={css.memoryFooter}>
                    <div className={css.tagRow}>
                      {mem.tags.map(tag => (
                        <span key={tag} className={css.tagChip}>#{tag}</span>
                      ))}
                    </div>
                    <div className={channelCss.saveActions}>
                      <button type="button" className={channelCss.buttonGhost} onClick={() => { startEdit(mem) }}>
                        编辑
                      </button>
                      <button
                        type="button"
                        className={channelCss.buttonGhost}
                        disabled={saving}
                        onClick={() => {
                          void onSaveMemory({
                            id: mem.id,
                            kind: mem.kind,
                            scope: mem.scope,
                            relationId: mem.relationId,
                            content: mem.content,
                            tags: mem.tags,
                            importance: mem.importance,
                            sourceChannel: mem.sourceChannel,
                            sourceSessionId: mem.sourceSessionId,
                            archived: !mem.archived,
                          })
                        }}
                      >
                        {mem.archived ? '取消归档' : '归档'}
                      </button>
                      <button
                        type="button"
                        className={channelCss.buttonDanger}
                        disabled={saving}
                        aria-label={`删除记忆 ${mem.id}`}
                        onClick={() => { void onDeleteMemory(mem.id) }}
                      >
                        <IconTrashOutlineRegular size={13} />
                        <span>删除</span>
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Secondary Column: Compact Always-Ready Memory Composer */}
        <aside className={css.memoryComposerCol} aria-label="记录或编辑星瑶记忆">
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <span className={css.catalogCode}>COMPOSE // MEMORY</span>
              <h3 className={channelCss.cardTitle}>
                {editingId !== undefined ? `编辑记忆（${editingId}）` : '新增一条长期记忆'}
              </h3>
              <p className={channelCss.cardDescription}>
                手动录入将立即用于跨渠道 Turn 召回，按作用域严格隔离。
              </p>
            </div>
            {editingId !== undefined && (
              <button type="button" className={channelCss.buttonGhost} onClick={resetForm}>
                取消编辑
              </button>
            )}
          </div>

          {formError !== null && (
            <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
              <span>{formError}</span>
            </div>
          )}

          <div className={css.composerStack}>
            <div className={css.composerPair}>
              <div className={channelCss.field}>
                <label className={channelCss.label} htmlFor="xy-mem-scope">隐私作用域（Scope）</label>
                <select
                  id="xy-mem-scope"
                  className={channelCss.select}
                  value={scope}
                  disabled={saving}
                  onChange={(event) => { setScope(event.target.value as MemoryScope) }}
                >
                  <option value="owner">{SCOPE_LABELS.owner}</option>
                  <option value="global">{SCOPE_LABELS.global}</option>
                  <option value="relation">{SCOPE_LABELS.relation}</option>
                </select>
              </div>

              <div className={channelCss.field}>
                <label className={channelCss.label} htmlFor="xy-mem-kind">记忆类型（Kind）</label>
                <select
                  id="xy-mem-kind"
                  className={channelCss.select}
                  value={kind}
                  disabled={saving}
                  onChange={(event) => { setKind(event.target.value as MemoryKind) }}
                >
                  <option value="semantic">{KIND_LABELS.semantic}</option>
                  <option value="episodic">{KIND_LABELS.episodic}</option>
                  <option value="procedural">{KIND_LABELS.procedural}</option>
                </select>
              </div>
            </div>

            {scope === 'relation' && (
              <div className={channelCss.field}>
                <label className={channelCss.label} htmlFor="xy-mem-relation">绑定关系 ID（relationId）</label>
                <input
                  id="xy-mem-relation"
                  type="text"
                  className={clsx(channelCss.input, channelCss.mono)}
                  value={relationId}
                  placeholder="例如 owner-primary 或 friend-alice"
                  disabled={saving}
                  onChange={(event) => { setRelationId(event.target.value) }}
                />
              </div>
            )}

            <div className={channelCss.field}>
              <label className={channelCss.label} htmlFor="xy-mem-tags">标签（逗号分隔，可选）</label>
              <input
                id="xy-mem-tags"
                type="text"
                className={channelCss.input}
                value={tagsText}
                placeholder="例如 偏好, 项目进展"
                disabled={saving}
                onChange={(event) => { setTagsText(event.target.value) }}
              />
            </div>

            <div className={channelCss.field}>
              <label className={channelCss.label} htmlFor="xy-mem-importance">
                <span>重要度（Importance）</span>
                <span className={css.charCount}>{importance.toFixed(2)}</span>
              </label>
              <div className={css.rangeRow}>
                <input
                  id="xy-mem-importance"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  className={css.rangeInput}
                  value={importance}
                  disabled={saving}
                  onChange={(event) => { setImportance(Number.parseFloat(event.target.value)) }}
                />
              </div>
            </div>

            <div className={channelCss.field}>
              <label className={channelCss.label} htmlFor="xy-mem-content">记忆内容</label>
              <textarea
                id="xy-mem-content"
                className={css.textarea}
                value={content}
                placeholder="用清晰、自包含的一两句话描述希望星瑶记住的事实、近况或偏好…"
                disabled={saving}
                onChange={(event) => { setContent(event.target.value) }}
              />
            </div>
          </div>

          <div className={channelCss.saveActions}>
            <button
              type="button"
              className={channelCss.buttonPrimary}
              disabled={saving || content.trim().length === 0}
              onClick={() => { void handleSave() }}
            >
              <IconPlusOutlineRegular size={14} />
              <span>{saving ? '保存中…' : editingId !== undefined ? '更新记忆' : '保存记忆'}</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}

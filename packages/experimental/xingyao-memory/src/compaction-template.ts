/**
 * Hoshiori companion-oriented compaction summary template.
 * Registered into `@deepseek-ai/dsh-compaction-basic` via its generic template
 * extension point so the upstream compaction engine stays product-agnostic.
 */
import type { CompactionSummaryTemplate } from '@deepseek-ai/dsh-compaction-basic'

const SUMMARY_OPEN_TAG = '<compacted-summary>'

/** Warm companion-oriented summarization directive for long-running personal chats. */
export const COMPANION_COMPACTION_INSTRUCTION = [
  '你现在负责把上面的这段对话整理成一份简洁、自然、不丢失关键脉络的「前情提要」，让助手在释放旧上下文后能无缝接着聊、接着做事。',
  '',
  '请严格按以下中文 Markdown 结构输出，保留每一节标题；某节确实没有内容时写「（无）」：',
  '',
  '## 当前主线与聊天氛围',
  '- [正在聊的话题、整体情绪/关系基调、对方当下的状态]',
  '',
  '## 重要事实与偏好纠正',
  '- [对方提到的重要近况、项目进展、明确喜好/禁忌，以及对助手的纠正]',
  '',
  '## 约定与进行中事项',
  '- [尚未完成的任务、承诺要跟进的事、涉及的关键路径/名称/决定]',
  '',
  '## 关键上下文补充',
  '- [继续对话必须记住的具体细节、数字、名称或背景]',
  '',
  '规则：',
  '- 用简洁自然的中文要点表述，忠实保留关键事实、原话意图、路径与决定，不要编造。',
  '- 如果是群聊，请按发言人昵称或 QQ 号分别归因各自的事实、偏好与观点，不要把不同群成员说过的话混成同一个人。',
  '- 不要提及「正在做摘要」或「上下文被压缩」本身。',
  '- 只输出前情提要正文，不要调用任何工具。',
  `- 如果上文已经包含 ${SUMMARY_OPEN_TAG} 区块，那是更早的前情提要：请保留仍然有效的事实，丢弃过时信息，并与新对话合并成一份统一的前情提要。`,
].join('\n')

/** Companion framing that reads like a natural memory recap instead of a cold engineering dump. */
export const COMPANION_CHECKPOINT_PREAMBLE =
  '[前情提要] 以下是由更早对话整理出的背景摘要，请作为已经历过的自然记忆直接接续后面的对话，不要生硬复述或提及整理过程。'

/** Complete summary template registered under the `'companion'` style name. */
export const COMPANION_COMPACTION_TEMPLATE: CompactionSummaryTemplate = Object.freeze({
  instruction: COMPANION_COMPACTION_INSTRUCTION,
  checkpointPreamble: COMPANION_CHECKPOINT_PREAMBLE,
})

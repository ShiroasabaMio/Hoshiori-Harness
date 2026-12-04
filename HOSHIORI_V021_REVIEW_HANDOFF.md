# Hoshiori v0.2.1 候选版本交接与交叉审查文档

> **用途**：供 GPT / 独立代码审查者对当前工作区（未提交）的全部改动进行架构、安全性、边界条件与代码质量交叉审查。审查完成后再决定是否整理提交、打包 `v0.2.1` 安装包并推送至 `origin/hoshiori-dev`。

---

## 1. 基本信息
- **仓库路径**：`E:\Projects\Hoshiori`
- **分支与基点**：`hoshiori-dev`（基于 `v0.2.0`，当前所有新改动均在工作区，尚未 `git commit` / `git push`）
- **目标**：将原 AstrBot 陪伴体系的关键能力（海马体记忆整理、混合 RAG、QQ 群聊/私聊自然对话节奏、多图视觉、人格预设与分会话路由、运行日志与 API 测速、独立表情包插件）干净地移植到 Hoshiori（DSH + Cordis 插件架构），同时**不改动原 AstrBot 目录、不改动 DSH 底层 `dsh-llm` 主干**。

---

## 2. 本轮核心模块与改动清单

### 模块 A：上下文压缩增强（`packages/compaction/compaction-basic`）
- **修改文件**：`src/types.ts`、`src/config.ts`、`src/summarizer.ts`、`src/region.ts`、`src/index.ts`
- **新增测试**：`tests/companion-compaction.spec.ts`
- **核心改动**：
  1. 新增可选 `maxThresholdTokens`，解决 1M 上下文窗口模型（如 Gemini 4）按比例触发压缩过晚的问题；保留窗口按 `Math.floor((thresholdTokens * retainRatio) / thresholdRatio)` 避免浮点截断误差。
  2. 新增 `summaryStyle: 'coding' | 'companion'`，陪伴模式生成中文 `[前情提要]`，未显式配置时省略该字段以保持既有配置兼容。
  3. 新增 `BasicCompactionEngine.updateRuntimePolicy(patch)`，支持记忆设置页热更新压缩策略，无需重启 Core。

### 模块 B：海马体后台记忆整理 + 混合 RAG（`packages/experimental/xingyao-memory`）
- **新增文件**：`src/consolidator.ts`、`src/rag.ts`、`tests/consolidation.spec.ts`、`tests/rag.spec.ts`
- **修改文件**：`src/domain.ts`、`src/recall.ts`、`src/index.ts`、`src/api.ts`
- **核心改动**：
  1. **海马体后台提炼（`consolidator.ts`）**：支持双触发（`compaction/summary` 立即触发 + 闲置防抖定时器），用 SHA-256 `hashConversationEntry` 去重，严格区分 `owner` 与 `relation` 作用域。
  2. **群聊情景记忆 TTL（`recall.ts`）**：`relation` 作用域的 `episodic` 记忆默认 30 天过期（`owner` 记忆不受影响）。
  3. **记忆设置域与 API（`domain.ts`、`api.ts`）**：新增独立存储域 `xingyao_memory_settings`（v1），注意已将 Zod v4 基础字段 `memorySettingsFields` 与 `.refine()` 拆开以支持 `.partial()`；保存时热同步至 `compaction.updateRuntimePolicy()`。
  4. **混合 RAG 引擎（`rag.ts`、`recall.ts`）**：
     - 默认启用零延迟本地中文双字/词项 BM25 相关性打分（每轮读取会话最新 `user/message` 文本），断网或未配向量模型时自动兜底。
     - 可选接入 3 类 Embedding 接口（Google Gemini Embedding / Voyage AI / OpenAI 兼容 `/v1/embeddings`），使用 Node 原生 `fetch()`，不改动 `dsh-llm`。
     - 向量按内容哈希缓存在 `~/.hoshiori/storages/xingyao_memory_vectors.json`，接口密钥支持引用环境变量，前端不回显明文。
     - 新增 `GET/POST /api/hoshiori/xingyao/rag`（`save` / `test` / `reindex`）。

### 模块 C：QQ OneBot 陪伴、群聊、防 DSML 泄露与会话共享（`packages/experimental/hoshiori-onebot`）
- **新增文件**：`src/group-buffer.ts`、`src/chat-rhythm.ts`、`src/group-gate.ts`、`tests/chat-rhythm-gate.spec.ts`、`tests/group-buffer.spec.ts`
- **修改文件**：`src/protocol.ts`、`src/source-routes.ts`、`src/adapter.ts`、`src/route.ts`、`src/config.ts`、`src/settings.ts`、`src/settings-api.ts`、`src/index.ts`
- **核心改动**：
  1. **群聊支持与安全隔离**：
     - 注册 `group` 路由（`send_group_msg`），白名单群（`allowGroupIds`）内允许所有非自身群成员发言/触发（对齐 AstrBot）；私聊仍严格校验 `allowUserIds`。
     - 群聊强制 `externalUserId = group:${groupId}`（绝不读取 `owner` 私人记忆）；群聊工具接入**安全二审门控**（`reviewGroupToolCall`：硬禁 `im_send/im_reply/bash/write/edit` 与敏感凭证参数，其余只读/搜索/看图工具由 `groupJudgeProvider / groupJudgeModel` 如 DeepSeek Flash 做 fail-closed 二审，未配置二审模型时默认全禁）。
     - 兼容 QQ `face / mface / record / video / forward / file / json / xml` 消息段转为可读占位符，不再因带表情丢弃整条消息。
     - 群聊门控（`group-gate.ts`）：支持 `mention_only` / `quiet` / `active` 模式、唤醒词、冷却、每日上限、机器人防对撞守卫（`botGuardEnabled` + `botAccountIds`）、轻量 Judge 裁判模型；支持引用回复首条气泡。
  2. **自然对话节奏与多模态**：
     - `MessageDebouncer` 合并连发消息；`splitIntoBubbles` 将长回复拆为 1–3 条自然气泡（保护代码块与列表）。
     - 解析入站 `image`、`at`、`reply`（本地缓存或 OneBot `get_msg` RPC），入站图片通过 Satori `h('img', ...)` 送入 `dsh-im` 多模态管线；出站 `OneBot.send` 支持同时发送 `text` 与 `base64://` `image` 段。
  3. **修复的三个线上关键缺陷**：
     - **DSML 原始工具调用泄露 & Gemini 群聊 `MALFORMED_FUNCTION_CALL` 根因修复**：`packages/experimental/im/src/tools.ts` 的 `tool:im` 系统提示词原本对 `hoshiori-onebot` 会话注入了“必须调用 `im_reply / im_send`，纯文本不会发到聊天”的强指令，导致零工具的群聊/私聊下 DeepSeek 漏出 `<｜DSML｜ calls>`、Gemini 直接报 `MALFORMED_FUNCTION_CALL`。现已在 `tools.ts` 为 `owner === 'hoshiori-onebot'` 切换为“直接输出自然纯文本、禁止调用 `im_*` 工具”，并在 `route.ts` 保留双重防线（拒绝 `im_*` + `sanitizeOutboundReply()`）。
     - **桌面查看 QQ 会话导致 QQ 失声 & 切模型不生效**：移除 `route.ts` 中误杀已打开会话的 `agents.get && !im.agentHost.live` 拦截（底层 `dsh-im/hosting.ts` 原生支持共享），并在 `agent/inbox/claimed`（`prepend: true`）将 QQ 频道配置的 `provider/model` 同步到恢复的会话上（同时保留被 `xingyao-core` 分会话路由覆盖的优先级）。

### 模块 D：人格预设库、系统提示词编辑、分会话路由与运行诊断（`packages/experimental/xingyao-core`）
- **新增文件**：`src/diagnostics.ts`
- **修改文件**：`src/domains.ts`、`src/snapshot.ts`、`src/index.ts`、`src/api.ts`、`tests/xingyao-core.spec.ts`
- **核心改动**：
  1. **人格预设库与系统提示词**：新增 `xingyao_persona_presets` 域与 `GET/POST /api/hoshiori/xingyao/personas`（`save` / `activate` / `delete`），预置「星瑶 · 陪伴态」「星瑶 · 严肃工程态」；支持最高 16,384 字符自定义系统提示词（留空则回退 5 项结构化属性）。
  2. **分会话人格与模型配置**：新增 `xingyao_session_routes` 域与 `GET/POST /api/hoshiori/xingyao/session-routes`，支持 6 级作用域（`session > qq_group/qq_friend > qq_group_default/qq_friend_default/desktop_default`）及**字段级继承**；在 `renderIdentitySection` 与 `agent/inbox/claimed` 热生效。
  3. **运行日志、Token 遥测与 API 延迟探针（`diagnostics.ts`）**：
     - 通过 Cordis 原生 `ctx.logger.exporter` 收集全 Core 日志（1000 条环形缓冲，正则脱敏 `Bearer` / `sk-` / `AIza` / `apiKey`）。
     - 监听 `session/event` 统计全会话各模型的调用次数、实际响应耗时与 Token（Input / Output / Cache Read / Total）。
     - `POST /api/hoshiori/xingyao/api-ping` 并发测速最多 10 个模型接口（15s 超时），返回首字延迟 TTFT、总耗时与错误摘要。

### 模块 E：独立表情包插件（`packages/experimental/hoshiori-memes`）
- **新增独立包**：`package.json`、`tsconfig.json`、`src/pack-store.ts`、`src/index.ts`、`src/api.ts`、`tests/hoshiori-memes.spec.ts`
- **注册点**：`packages/bundle/web-app/package.json`、`packages/bundle/web-app/cordis.patch.yml`
- **核心改动**：
  - 独立 Cordis 服务 `hoshioriMemes`，100% 兼容 AstrBot `meme_manager` 图包目录协议（`packs/<id>/manifest.json` + `memes_data.json` + `memes/<category>/*` + `registry.json`）。
  - 系统提示词注入可选 `[meme:类别]` 引导，出站时由 `hoshiori-onebot` 可选调用 `extractAndPickMeme()` 剥离标签并按冷却/概率/去重发图（零硬耦合）。
  - 暴露 `/api/hoshiori/memes/*`（含带路径穿越校验的 `/asset` 缩略图接口）。
  - 已将用户原 AstrBot 两套图包（433 张）无损复制至本机 `C:\Users\Baifqy\.hoshiori\memes\packs\`。

### 模块 F：前端工作台与可视化升级（`packages/client/ui-settings-general`）
- **新增组件**：
  - `src/client/xingyao/MemorySettingsPanel.tsx` + `MemoryRagSection.tsx`（记忆压缩 + 海马体 + RAG 配置）
  - `src/client/channels/ChatRhythmPanel.tsx`（QQ 节奏、群聊策略、机器人守卫、Judge 联动下拉）
  - `src/client/xingyao/SessionRoutesSection.tsx`（分会话人格与模型路由）
  - `src/client/xingyao/DiagnosticsPanel.tsx` + `VisualCharts.tsx`（独立「诊断与日志」栏目 + 纯 SVG 延迟分段柱状图、Token 环形图、响应耗时面积折线图、迷你 Sparkline、日志分布条、可拖拽与全屏日志终端）
  - `src/client/xingyao/MemePacksPanel.tsx`（独立「表情包」栏目，图包开关 + 分类缩略图画廊）
- **修改组件**：`IdentityEditorPanel.tsx`（人格预设库 + 行内/大窗口系统提示词编辑器）、`XingyaoSpacePage.tsx`、`DesktopWorkspaceBar.tsx`、`SpaceHome.tsx`（3 节点健康脉搏条）、`CommunicationChannelsSection.tsx`、`XingyaoSpace.module.css`、`xingyao-api.ts`、`space-store.ts`。

---

## 3. 已通过的构建与测试清单

| 包 / 模块 | 检查项 | 结果 |
| --- | --- | --- |
| `@deepseek-ai/dsh-compaction-basic` | `oxlint` + `tsc -b` + `tsdown` + `compaction-basic.spec.ts` (131) + `companion-compaction.spec.ts` (4) | **135/135 通过** |
| `@deepseek-ai/dsh-experimental-xingyao-core` | `oxlint` (新文件) + `tsc -b` + `tsdown` + `xingyao-core.spec.ts` | **6/6 通过** |
| `@deepseek-ai/dsh-experimental-xingyao-memory` | `oxlint` (新文件) + `tsc -b` + `tsdown` + `xingyao-memory.spec.ts` (8) + `consolidation.spec.ts` (4) + `rag.spec.ts` (2) | **14/14 通过** |
| `@deepseek-ai/dsh-hoshiori-onebot` | `tsc -b` + `tsdown` + `chat-rhythm-gate.spec.ts` (9) + `group-buffer.spec.ts` (4) | **13/13 通过** |
| `@deepseek-ai/dsh-hoshiori-memes` | `tsc -b` + `tsdown` + `hoshiori-memes.spec.ts` | **1/1 通过** |
| `@deepseek-ai/dsh-client-ui-settings-general` | `oxlint` (新增/修改组件) + `tsdown` client bundle (`439.37 kB`) + `xingyao-space.client.spec.tsx` | **1/1 通过** |
| `@deepseek-ai/hoshiori-desktop` | `core.test.mjs` | **3/3 通过** |

---

## 4. 请 GPT 重点交叉审查的清单（Review Focus）

1. **权限与隔离边界（高优先级）**：
   - `packages/experimental/hoshiori-onebot/src/protocol.ts`、`source-routes.ts`、`route.ts`：放行白名单群内全员后，确认群聊绝无可能绕过 `externalUserId = group:${groupId}` 读取 `owner` 记忆或调用任何工具（含 `im_*`）。
   - `packages/experimental/hoshiori-memes/src/pack-store.ts`（`resolveAssetPath`）：核查 `/api/hoshiori/memes/asset` 路径穿越防护在 Windows 路径与编码字符下是否严密。
   - `packages/experimental/xingyao-memory/src/rag.ts` & `packages/experimental/xingyao-core/src/diagnostics.ts`：核查 API Key 脱敏、环境变量读取及日志脱敏正则是否存在漏脱敏或误伤。
2. **事件顺序与并发竞态（中优先级）**：
   - `hoshiori-onebot/src/route.ts`（`prepend: true` 的 `agent/inbox/claimed`）与 `xingyao-core/src/index.ts`（普通顺序的 `agent/inbox/claimed`）：确认分会话路由覆盖模型的优先级是否稳定高于 QQ 频道默认模型，以及当用户清除分会话模型覆盖后会话如何回退。
   - `xingyao-memory/src/index.ts`：`warmQueryVector()` 是异步预热，首轮发问与 `recallForSnapshot()` 同步执行之间存在「当轮先用 BM25，后续相同/相近查询命中向量缓存」的异步时序——评估是否需要在 `agent/pre-step`（异步 hook）里做短超时（如 400ms）实时向量化，让当轮即命中向量。
   - `hoshiori-onebot/src/route.ts` 移除 `agents.get && !im.agentHost.live` 拦截后，评估当桌面用户与 QQ 同时向同一会话发消息时，`pending.otherClaims` 与 `observe()` 的并发隔离是否足够稳健。
3. **打包与回归检查（发布前必查）**：
   - `git status` 中存在部分之前分支遗留/连带改动（如 `ui-conversation`、`ui-layout`、`ui-schedule`、`ui-theme` 等）；在正式 `git commit` 前需确认是整包提交还是按模块拆分提交。
   - `hoshiori-onebot/tests/adapter.spec.ts` 与 `settings-api.spec.ts` 尚未在本次改完群聊放行全员后重跑，发布前需全量跑一遍确认无旧断言冲突。
   - `packages/experimental/xingyao-memory/src/rag.ts` 的配置/向量缓存默认写死在 `join(homedir(), '.hoshiori', 'storages')`，评估是否应支持跟 `profileContext.dir` 对齐以支持多 profile 隔离。

---

## 5. 审查通过后的发布步骤（待确认）
1. 按 GPT 审查意见修复高/中优先级问题并补跑全量受影响测试（含 `adapter.spec.ts`、`settings-api.spec.ts`、`ui-settings-general` 全套）。
2. 执行 `pnpm --filter @deepseek-ai/hoshiori-desktop run bundle` 打出 `v0.2.1` Windows NSIS 安装包并归档备份。
3. 整理 `git commit`、`git tag v0.2.1` 并推送 `origin/hoshiori-dev`。

# Hoshiori（星织）

基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（[Cordis](https://github.com/cordiverse/cordis) 全插件化架构）深度定制的桌面端与多渠道 AI 陪伴 / 工作台应用，围绕原生智能体「**星瑶**」构建。

Hoshiori 将日常情感陪伴、长期统一记忆、QQ（OneBot 11）私聊与群聊互动、表情包表达、多模型分会话路由、自动化定时任务与实时诊断工作台整合在一个本地优先的桌面应用中。

> 最新版本：**[v0.2.1](https://github.com/ShiroasabaMio/Hoshiori-Harness/releases/tag/v0.2.1)** · 完整变更记录见 [CHANGELOG.md](CHANGELOG.md)

---

## 界面预览

### 陪伴模式 · 星瑶空间概览
清爽柔和的日常陪伴大厅：包含快捷对话入口、主体档案 / 记忆库 / 关系直达卡片，以及一键启停的 **QQ 猫猫聊天总闸**。

![陪伴模式 - 星瑶空间概览](docs/screenshots/living-home.png)

### 工作模式 · 认知控制台
切换至工作模式后自动进入暗色控制台视图，聚合自动化任务、通道配置、实时诊断与核心运行状态条，且切换模式时自动保留当前页面与未保存草稿。

![工作模式 - 认知控制台](docs/screenshots/operations-home.png)

### 统一记忆库
按隐私作用域（`owner` 主人私密 / `global` 全局 / `relation` 指定关系）与类型筛选浏览和编辑记忆，支持海马体后台整理、30 天短期关系 TTL 与混合 RAG 召回。

![星瑶空间 - 记忆库](docs/screenshots/memory-vault.png)

### 诊断与日志工作台
内置 API 延迟探针（TTFT / 总耗时）、Token 与响应耗时统计图表，以及自动脱敏的实时 Core 运行日志流。

![星瑶空间 - 诊断与日志](docs/screenshots/diagnostics.png)

---

## 核心特性

### 1. 统一权威记忆库与混合 RAG 召回
- **统一数据源（`unifiedMemory`）**：Hoshiori Core 作为唯一记忆存储与写入入口，支持从外部记忆源（如 Dayweave、旧版 Obsidian `猫猫记忆`）预览与幂等迁移，保留过期时间与永久遗忘墓碑。
- **作用域硬隔离**：区分 `owner`（仅主人私聊/桌面可见）、`global`（跨渠道共识）与 `relation`（按关系绑定匹配），群聊场景严格隔离主人私有记忆。
- **海马体后台整理 + 混合召回**：支持对话空闲整理与上下文压缩摘要双触发；内置零延迟中英文 BM25 词法召回，并可选配 Gemini / Voyage / OpenAI 兼容 Embedding 向量检索（带本地内容哈希缓存与独立密文存储）。
- **规划只读接口**：对外提供本机 loopback 只读规划检索接口，方便联动日程规划工具。

### 2. QQ OneBot 11 陪伴与群聊安全接话
- **首页总闸开关**：在陪伴大厅和认知控制台均提供「QQ 猫猫聊天总闸」，一键启停 QQ 消息处理且完整保留配置。
- **私聊自然节奏**：支持连发消息防抖合并、分段气泡输出与自动撤回/重试保护。
- **群聊自然接话与视觉补拉**：
  - 维护群聊近期上下文滑动缓冲（包含星瑶自身回复与 60 秒内发言人近期图片自动关联）。
  - 支持自然回复裁判（带超时取消）与引用消息归属校验。
  - 收到仅含 `file` 缺少 `url` 的图片段时自动调用 `get_image` 补拉，引用带图消息时同步传递被引用图片。
- **两层群聊工具安全二审**：本地硬禁/只读白名单 + 独立模型二次审查（仅显式 `ALLOW` 放行，默认 fail-closed）。

### 3. 独立表情包插件（`hoshiori-memes`）
- 兼容 AstrBot `meme_manager` 图包目录结构，支持在工作台预览缩略图、开关图包、调整发送概率与防刷屏冷却。
- 系统提示词仅注入校验后的安全类别标识，文件读取严格校验路径边界。

### 4. 多人格预设、分会话路由与诊断观测
- 支持多人格预设管理、系统提示词编辑与 6 层作用域的模型/人格分会话路由。
- 内置诊断工作台：支持按需测试模型 API 延迟（TTFT / 总耗时）、查看 Token 与耗时分布，以及增量拉取并自动脱敏的 Core 日志流。

---

## 快速开始

### 方式一：下载 Windows 桌面安装包（推荐）

前往 [Releases 页面](https://github.com/ShiroasabaMio/Hoshiori-Harness/releases) 下载最新版本的 Windows 安装包（如 `Hoshiori_0.2.1_x64-setup.exe`），双击安装即可使用。

> 桌面端内置 Tauri 外壳与单文件 SEA Core，无需手动配置 Node.js 或命令行环境。

### 方式二：从源码运行（Web / 开发模式）

需要 `Node.js` 与 `pnpm`：

```sh
git clone https://github.com/ShiroasabaMio/Hoshiori-Harness.git
cd Hoshiori-Harness
pnpm install
pnpm run build
pnpm dsh web
```

默认会在本地启动 Web UI（`http://127.0.0.1:3080`）并自动打开浏览器；若不需要自动打开浏览器，可附加 `--no-open`。

开发调试前端插件时，可使用一体化热重建命令：

```sh
pnpm run dev:web
```

---

## 核心目录结构

| 路径 | 说明 |
| --- | --- |
| `apps/hoshiori-desktop` | Hoshiori Windows 桌面端（Tauri + 单文件 SEA Core 打包） |
| `packages/experimental/xingyao-core` | 星瑶主体档案、关系绑定、人格预设、分会话路由与诊断日志核心服务 |
| `packages/experimental/xingyao-memory` | 统一记忆库、海马体整理、混合 RAG 检索引擎与迁移工具 |
| `packages/experimental/hoshiori-onebot` | QQ OneBot 11 通道适配器、群聊缓冲/裁判、工具二审与聊天节奏控制 |
| `packages/experimental/hoshiori-onebot-bridge` | 可插拔 OneBot 协议端侦测与一键拉起插件（支持 SnowLuma / NapCat / Lagrange / 自定义） |
| `packages/experimental/hoshiori-memes` | 独立表情包与图包管理插件 |
| `packages/client/ui-settings-general` | 星瑶空间前端界面（概览、记忆库、关系、通信、表情包、诊断工作台） |
| `packages/client/ui-schedule` | 自动化定时任务管理界面 |

### 插件开发文档

Hoshiori 完全兼容 DeepSeek Harness（Cordis）插件生态，并额外提供星瑶专属服务槽位。编写与接入自定义插件请阅读：

- **[Hoshiori 插件开发指南](docs/hoshiori-plugin-guide.md)**

---

## 安全与上游致谢

- 使用前请先阅读安全提示：[SAFETY.md](SAFETY.md)
- 本项目基于 [DeepSeek AI](https://deepseek.com) 开源的 [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) 与 [Cordis](https://github.com/cordiverse/cordis) 构建，感谢上游团队的出色架构设计。

## 开源协议

本项目遵循 [MIT](LICENSE) 协议开源。第三方依赖与许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

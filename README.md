# Hoshiori（星织）

基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（[Cordis](https://github.com/cordiverse/cordis) 全插件化架构）打造的桌面端与多渠道伴随式 AI 应用，围绕原生智能体「**星瑶**」构建。

Hoshiori 将星昼日常陪伴、星夜认知工作台、长期统一记忆、QQ（OneBot 11）私聊与群聊多模态互动、表情包表达、可插拔协议端管理、多模型分会话路由、自动化定时任务与实时诊断观测整合在一个本地优先的 Windows 桌面应用中。

> 最新版本：**[v0.3.0](https://github.com/ShiroasabaMio/Hoshiori-Harness/releases/tag/v0.3.0)** · 完整变更记录见 [CHANGELOG.md](CHANGELOG.md)

---

## 界面预览

### 星昼 · 伴随模式（Living）
温暖通透的瑞士 12 栏日常陪伴大厅：包含精修「星织」矢量字标、三构图平面立绘舞台（每 12 秒自动轮换「整理卡片 / 掌心托星 / 侧身理袖」，支持手动切换与暂停）、快捷对话与记忆摘录入口、底部 `HOSHIYO` 台词栏，以及同步状态的 **QQ 陪聊总闸**。

![星昼伴随模式 - 星瑶空间主页](docs/screenshots/living-home.png)

### 星夜 · 工作模式（Operations）
切换至工作模式后进入全子页统一暗色控制台，聚合自动化定时任务摘要、通道配置、实时诊断、模块入口与核心运行状态，且切换模式时自动保留当前页面与未保存草稿。

![星夜工作模式 - 认知控制台](docs/screenshots/operations-home.png)

### 统一记忆库与混合 RAG
按隐私作用域（`owner` 主人私密 / `global` 全局 / `relation` 指定关系）与类型筛选浏览和编辑记忆，支持海马体后台整理、30 天短期关系 TTL、多源幂等导入以及端点隔离的混合 RAG 向量召回。

![星瑶空间 - 统一记忆库](docs/screenshots/memory-vault.png)

### 诊断与日志工作台
内置多模型 API 延迟探针（TTFT / 总耗时 + 常见英文报错中文翻译）、Token 与耗时统计图表，以及自动脱敏并落盘的实时 Core 运行日志流。

![星瑶空间 - 诊断与日志](docs/screenshots/diagnostics.png)

---

## 核心特性

### 1. 星昼 / 星夜双模式空间与产品层解耦
- **瑞士 12 栏双模式 UI**：所有产品界面收敛于独立包 `@deepseek-ai/dsh-client-ui-hoshiori`，提供星昼伴随 / 星夜工作两套完整语义配色，支持宽屏与窄窗响应式适配及 `prefers-reduced-motion` 减动效契约。
- **彻底解耦的产品 Bundle**：通过 `@deepseek-ai/dsh-hoshiori-app` 独立装配星瑶后端、IM/OneBot、表情包、协议端管理与 `ui-hoshiori`；上游通用包（`ui-layout`、`ui-schedule`、`ui-settings-general`、`web-app`、`compaction-basic`）保持干净无反向依赖。
- **中文报错翻译**：客户端自动将 17 类常见英文 API / 网络 / 鉴权 / 流式 JSON 截断错误转为清晰可操作的中文提示。

### 2. 统一权威记忆库与混合 RAG 召回
- **统一数据源（`unifiedMemory`）**：Hoshiori Core 作为唯一记忆存储与写入入口，支持从 Dayweave、旧版 Obsidian `猫猫记忆` 预览与幂等迁移，保留过期时间与永久遗忘墓碑（遗忘期间自动拦截在途向量回写）。
- **作用域与关系硬隔离**：区分 `owner`（仅主人私聊/桌面可见）、`global`（跨渠道共识）与 `relation`（按关系绑定匹配），禁止不同群或群与私聊共用 `relationId`，群聊严格隔离主人私密记忆。
- **海马体后台整理 + 混合召回**：支持对话空闲整理与陪伴式上下文压缩（群聊自动按发言人分别归因）；内置零延迟中英文 BM25 词法召回，可选配 Gemini / Voyage / OpenAI 兼容 Embedding 向量检索（缓存键与凭据严格按端点隔离）。
- **规划只读接口**：对外提供本机 loopback 只读规划检索接口（`POST /api/hoshiori/xingyao/memory/v1/planning-search`），方便联动日程规划工具。

### 3. QQ OneBot 11 全链路多模态与群聊安全接话
- **群聊/私聊看图全链路**：支持 `im_read_image` 只读看图与直接视觉块投递，兼容 8 MiB 大图 Base64 RPC 回包、本地图路径安全校验，以及 Clash/Mihomo TUN Fake-IP（`198.18.0.0/15`）下的 QQ 官方图床精准直拉兜底（不放松 SSRF 防线）。
- **精准触发、引用与防刷屏**：支持纯 `@` / 纯引用唤醒与坏段容错；唤醒词仅匹配当条发言；按触发消息绑定出站引用不串人；主动模式在途预留贯穿完整回合，严格守住冷却、日限额与 bot-guard。
- **私聊自然节奏与权限边界**：连发消息按会话串行合批并按消息 ID 去重、支持分段气泡输出；私聊工具权限严格校验 `xingyao` 绑定 `role === 'owner'`，普通好友不越权；群聊工具执行两层安全审查（本地硬禁/只读白名单 + 独立模型 fail-closed 二审）。

### 4. 可插拔协议端管理与独立表情包插件
- **协议端侦测与一键拉起（`hoshiori-onebot-bridge`）**：内置 **SnowLuma / NapCat / Lagrange.OneBot / 自定义协议端** 预设，支持端口 HTTP 身份探测、QQ 进程冲突检测，并通过 WMI 脱离 Core Job Object 后台无黑窗拉起（重启 Hoshiori Core 或退出客户端不中断协议端）。
- **独立表情包插件（`hoshiori-memes`）**：兼容 AstrBot `meme_manager` 图包目录，支持缩略图预览、开关图包、发送概率与冷却控制，图文混发无 `[image]` 占位符残留。

### 5. 多人格预设、分会话路由与诊断观测
- 支持多人格预设管理、系统提示词编辑与 6 层作用域的模型/人格分会话路由。
- 内置诊断工作台：支持并发测试模型 API 延迟（TTFT / 总耗时）、查看 Token 与耗时分布、自动脱敏落盘 `~/.hoshiori/logs/runtime-latest.log`，桌面端外链与本机协议端 WebUI 链接自动调用系统默认浏览器打开。

---

## 快速开始

### 方式一：下载 Windows 桌面安装包（推荐）

前往 [Releases 页面](https://github.com/ShiroasabaMio/Hoshiori-Harness/releases) 下载最新版本的 Windows 安装包（如 `Hoshiori_0.3.0_x64-setup.exe`），双击覆盖安装即可使用。

> 桌面端内置 Tauri 外壳与单文件 SEA Core，无需手动配置 Node.js 或命令行环境。

### 方式二：从源码运行（Web / 开发模式）

需要 `Node.js` 与 `pnpm`：

```sh
git clone https://github.com/ShiroasabaMio/Hoshiori-Harness.git
cd Hoshiori-Harness
pnpm install
pnpm run build
pnpm dsh web --patch packages/bundle/hoshiori-app/cordis.patch.yml
```

快速调试星瑶前端界面（单包打包约 0.5 秒）：

```sh
pnpm --filter @deepseek-ai/dsh-client-ui-hoshiori run bundle
pnpm run dev:web --skip-build --scope ui-hoshiori -- --patch packages/bundle/hoshiori-app/cordis.patch.yml
```

---

## 核心目录结构

| 路径 | 说明 |
| --- | --- |
| `apps/hoshiori-desktop` | Hoshiori Windows 桌面端（Tauri 壳层 + 单文件 SEA Core 打包） |
| `packages/bundle/hoshiori-app` | Hoshiori 产品组合 Bundle（挂载星瑶后端、IM/OneBot、表情包、协议端与产品前端） |
| `packages/client/ui-hoshiori` | 独立 Hoshiori 产品前端包（星昼/星夜首页、立绘舞台、记忆库、通道、表情包与诊断工作台） |
| `packages/experimental/xingyao-core` | 星瑶主体档案、关系绑定、人格预设、分会话路由与诊断日志核心服务 |
| `packages/experimental/xingyao-memory` | 统一记忆库、海马体整理、混合 RAG 检索引擎、陪伴压缩模板与迁移工具 |
| `packages/experimental/hoshiori-onebot` | QQ OneBot 11 通道适配器、群聊缓冲/裁判、工具二审与聊天节奏控制 |
| `packages/experimental/hoshiori-onebot-bridge` | 可插拔 OneBot 协议端侦测与脱离拉起插件（支持 SnowLuma / NapCat / Lagrange / 自定义） |
| `packages/experimental/hoshiori-web-search` | 可插拔第三方联网搜索插件（支持 Tavily / 博查 / Brave / Serper / Exa / SearXNG / 自定义接口） |
| `packages/experimental/hoshiori-memes` | 独立表情包与图包管理插件 |

### 插件开发文档

Hoshiori 完全兼容 DeepSeek Harness（Cordis）插件生态，并额外提供星瑶专属服务与前端槽位。编写与接入自定义插件请阅读：

- **[Hoshiori 插件开发指南](docs/hoshiori-plugin-guide.md)**

---

## 安全与上游致谢

- 使用前请先阅读安全提示：[SAFETY.md](SAFETY.md)
- 本项目基于 [DeepSeek AI](https://deepseek.com) 开源的 [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) 与 [Cordis](https://github.com/cordiverse/cordis) 构建，感谢上游团队的出色架构设计。

## 开源协议

本项目遵循 [MIT](LICENSE) 协议开源。第三方依赖与许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

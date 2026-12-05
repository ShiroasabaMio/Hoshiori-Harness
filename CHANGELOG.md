# Hoshiori 更新日志

## v0.2.2（2026-12-05）

### 前端产品层解耦（`ui-hoshiori`）
- 新增独立前端插件包 `@deepseek-ai/dsh-client-ui-hoshiori`，将星瑶空间、统一记忆 UI、QQ 通道、协议端管理、表情包、诊断面板、品牌资产与独立语言包从 `ui-settings-general` 完整拆出；禁用 `ui-hoshiori` 后原版设置、聊天与日程均可独立启动。
- 移除桌面端星瑶空间重复的「概览」标签；新增中文插件开发指南 [docs/hoshiori-plugin-guide.md](docs/hoshiori-plugin-guide.md)。

### 可插拔 OneBot 协议端侦测与一键拉起插件
- 新增独立插件 `@deepseek-ai/dsh-hoshiori-onebot-bridge`，与 `hoshiori-onebot` 核心解耦；内置 **SnowLuma / NapCat / Lagrange.OneBot / 自定义协议端** 4 套预设模板。
- 支持本机端口状态探测、启动前 QQ 进程占用冲突检测、无黑窗脱离会话后台拉起（Hoshiori 重启也不中断协议端）以及自动脱敏的启动日志查看。
- 星瑶空间 → **通信 → 协议端管理** 新增可视化状态条、一键拉起、打开管理页与模板切换面板。

### QQ 看图、表情包与统一记忆库体验修复
- **QQ 群聊/私聊看图全链路修复**：开启视觉时在私聊与群聊均直接放行只读的 `im_read_image`（不再被默认工具限制或 `im_*` 规则误拦截）；将 `im` 单条消息体积上限 `maxInputBytes` 由 `256 KB` 提升至 `8 MB`；补充 `get_image` 本地路径读取兜底与 `[图片 #编号]` 提示词指引。
- **表情包发送去 `[image]` 占位符**：修复 Satori `toText()` 把 `<img>` 节点转成字面量 `[image]` 一起发出的问题。
- **统一记忆库 UI 与默认配置统一**：`web-app` 默认启用 `unifiedMemory: true`、`obsidianWriteBack: false`，记忆设置页全面替换旧 Obsidian 文案与开关；人格预设简介上限放宽至 `4096` 字。
- **运行日志自动脱敏落盘**：Core 实时日志自动脱敏同步写入 `~/.hoshiori/logs/runtime-latest.log`（超过 2 MB 自动轮转），并修复 `Error` 对象打印为 `[object Object]` 的问题。

---

## v0.2.1（2026-12-04）

### 核心记忆与 RAG 检索
- **统一权威记忆库（`unifiedMemory`）**：Hoshiori Core 成为唯一记忆来源与写入入口；支持从 Dayweave 私人记忆与旧 Obsidian `猫猫记忆` 预览、幂等导入、保留过期时间与永久遗忘墓碑，并对外提供本机只读规划检索接口（`POST /api/hoshiori/xingyao/memory/v1/planning-search`）。
- **海马体后台整理 & 混合 RAG 召回**：新增对话空闲整理与压缩摘要双触发机制、关系短期记忆 30 天 TTL；内置零延迟中英文 BM25 词法召回，并支持选配 Gemini / Voyage / OpenAI 兼容 Embedding 向量检索与本地内容哈希缓存；RAG API Key 按 `(provider, normalizedBaseUrl)` 隔离落盘（`0o600`），不写入明文配置。
- **上下文压缩热更新**：`compaction-basic` 支持最大阈值、陪伴摘要风格及跨预设实时热同步。

### QQ OneBot 11 陪伴与群聊增强
- **首页「QQ 猫猫聊天总闸」**：新增 `POST /api/hoshiori/onebot/toggle` 热切换接口，并在陪伴大厅与工作台提供一键开关，随时启停 QQ 消息处理且保留全部配置。
- **群聊自然接话与两层工具安全二审**：支持群聊允许列表、近期上下文滑动缓冲（含星瑶自身回复与 60 秒内发言人近期图片自动关联）、自然回复裁判（带超时取消）与引用消息归属校验；群聊工具执行经过本地硬禁/只读白名单 + 独立模型二审（`ALLOW` 才放行，默认 fail-closed），并按真实群来源硬隔离主人私有记忆。
- **图片补拉与引用看图**：收到仅带 `file` 无 `url` 的图片段时自动调用 `get_image` 兜底；引用带图消息时同步传递被引用图片；私聊连发消息防抖合并与气泡拆分自然输出；修复 `ctx.root` 严格注入与 `tools.restrict()` 未注册工具交集问题。

### 独立表情包插件
- 新增 `@deepseek-ai/dsh-hoshiori-memes`，兼容 AstrBot `meme_manager` 图包格式，支持工作台缩略图预览、开关图包与防刷屏冷却；系统提示仅注入校验后的类别标识，文件读取校验 `realpath()` 边界。

### 人格预设、分会话路由与诊断工作台
- 支持多人格预设管理、系统提示词编辑与 6 层作用域模型/人格分会话路由（删除覆盖后自动回退默认模型）。
- 新增诊断与日志工作台：API 延迟探针（TTFT / 总耗时）、Token 与响应耗时可视化图表、脱敏实时 Core 日志流（支持 `sinceId` 增量轮询、按可见栏目刷新及窗口隐藏自动暂停）。

### 桌面交互与界面优化
- 模式切换保留当前页面与未保存草稿；陪伴大厅主操作区与工作台任务主区重组，工作台可直接打开下一项任务详情或进入手动创建，状态读数合并为紧凑状态条并在异常时展开诊断入口。
- 星瑶空间改为分阶段按需加载（首屏仅发 3 个基础请求）；640px 窄窗导航与详情页头部自动压缩，记忆库在窄窗支持单条详情与返回恢复滚动位置；修复全部主题规范校验与深色选中态对比度。

---

## v0.2.0
- 首个 Hoshiori Windows 桌面端完整发行版（Tauri + 单文件 SEA Core + 星瑶空间与 OneBot 11 通信基础能力）。

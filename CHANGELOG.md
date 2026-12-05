# Hoshiori 更新日志

## v0.3.0（2026-12-05）

### 全新星昼 / 星夜双模式视觉与瑞士 12 栏主页
- **瑞士 12 栏统一首页与三构图立绘舞台**：重构星昼（伴随模式）与星夜（工作模式）首页布局，新增精修「星织」同接笔破框星角矢量字标（`BrandWordmark`）与三构图平面立绘舞台（`PortraitStage`，默认每 12 秒自动轮换「整理卡片 / 掌心托星 / 侧身理袖」，支持手动切换、暂停、页面隐藏暂停与 `prefers-reduced-motion` 适配；5 张立绘与装饰素材由 4.68 MB 压缩至 579 KB）。
- **星夜工作模式全子页暗色统一**：覆写工作模式下局部语义表面与文字 Token，消除切子页白底闪白与对比度失真；统一 `<Switch>` 控件、修复记忆页 RAG 锚点跳转与 BM25 通栏排版、为诊断分布条补齐彩色图例。
- **常见接口与网络报错中文翻译**：新增客户端报错翻译层（`error-i18n.ts`），把 API 延迟测试、RAG 向量测试、协议端与通道中的 17 类常见英文底层错误（如流式 JSON 截断、401/402/403/404/429/5xx、超时、断流、DNS/TLS 错误）转为可操作的中文提示并保留简短原文。

### 产品层彻底解耦（`ui-hoshiori` / `compaction-basic` / `hoshiori-app`）
- **通用前端包清零产品名插槽**：将 `hoshiori.*` 槽位与 `OperationsSchedule` 从 `ui-layout` / `ui-schedule` 迁回独立包 `@deepseek-ai/dsh-client-ui-hoshiori`，移除 `AppFrame` 硬编码产品顶栏，禁用产品插件后原版 DSH 界面可干净独立启动。
- **上游压缩引擎通用化**：拆掉 `compaction-basic` 对 `xingyaoMemory` 的反向依赖，改为基于 `ctx[Context.root]` 的通用策略解析器与摘要模板注册扩展点（彻底修复新建会话 `cannot get property "root" without inject` 报错，并支持热卸载恢复静态配置）。
- **独立产品 Bundle（`packages/bundle/hoshiori-app`）**：将星瑶后端、IM/OneBot、表情包、协议端管理、第三方联网搜索、QQ preset 与 `ui-hoshiori` 迁入独立 `@deepseek-ai/dsh-hoshiori-app`，`web-app` 恢复为纯原版 DSH。
- **可插拔第三方联网搜索（`@deepseek-ai/dsh-hoshiori-web-search`）**：新增独立搜索提供方插件，接入 DSH 原生 `web_search` 能力，内置 **Tavily / 博查（Bocha）/ Brave / Serper / Exa / SearXNG / 自定义兼容接口** 7 套配置，支持端点绑定独立密文存储与一键测试搜索（入口：星瑶空间 → 模块与能力 / 设置 → 插件 → Web 搜索）。

### QQ 群聊/私聊全链路加固（34/34 隔离端到端实测通过）
- **QQ 看图与 TUN Fake-IP 彻底打通**：修复群聊工具注册表调用 `tools.getAll()`、投递启用 `media: visionEnabled`、对齐 IM 提示词；`transport.ts` 拆分 8 MiB RPC 帧上限与 64 KiB 入站事件上限（超限以标准 `1009` 优雅关闭可重连）；新增 QQ 官方 HTTPS 图床在 Clash/Mihomo TUN Fake-IP（`198.18.0.0/15`）下的精准直拉兜底（不放开 `media.source.internal`，零削弱 SSRF 防线）；补充本地图 `realpath` 与真实魔数校验。
- **群聊交互、引用与配额修透**：修复纯 `@`/纯引用/坏段丢整条消息、无判官防乱插话、引用历史不误触发唤醒词、按触发消息绑定出站引用防多人串人、关引用时零 `reply` 且表情包不重复引用、主动模式预留贯穿完整回合防止并发穿透冷却/日限额、撤掉未实现的 `im_members`、群缓冲存储上限放宽至 100 条 / 240 分钟并强化群聊多发言人归因。
- **私聊与记忆隐私防线**：私聊工具开关严格校验 `xingyao` 绑定 `role === 'owner'`；私聊引用机器人自发消息严格校验收件人归属；私聊合批按会话串行并按消息 ID 去重；禁止不同群或群与私聊共用同一 `relationId`；RAG 修复向量缓存键纳入端点、切换端点同步解绑环境变量凭据、局部 PATCH 不再重置省略字段、遗忘期间墓碑防旧向量回写。

### Windows 桌面壳层与协议端稳定性
- **协议端真正脱离 Core 存活**：Tauri Job Object 启用 `JOB_OBJECT_LIMIT_BREAKAWAY_OK`，Windows 协议端通过 WMI `Win32_Process.Create` 脱离进程树拉起，重启 Core 或退出客户端不再误杀 SnowLuma；修复工作目录校验与未捕获 `error` 导致 Core 退出的问题，并新增端口 HTTP 身份探测防误判占用。
- **客户端外链与托盘退出**：放行 `https://` 外链与本机 `127.0.0.1` / `localhost` 协议端 WebUI 链接走系统默认浏览器打开；封死托盘退出的极端竞态；大厅 QQ 总开关在 `restartRequired` 时如实提示待重启，并修复设置页供应商/目录校验竞态、参数空格拆分、面板首屏报错空白与懒加载失败不重试问题。

---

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

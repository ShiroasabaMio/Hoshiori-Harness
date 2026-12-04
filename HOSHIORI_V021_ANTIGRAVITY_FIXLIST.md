# Hoshiori v0.2.1 修复清单 · Antigravity

工作目录为 `E:\Projects\Hoshiori`，分支为 `hoshiori-dev`，已提交基点为 `45189dc438`（`v0.2.0`）。候选版包含多项未提交及未跟踪改动。开始每批前核对 `git status --short` 和该批涉及的差异，保留已有修改。先看 [候选交接](HOSHIORI_V021_REVIEW_HANDOFF.md)、[审查报告](.artifacts/HOSHIORI_V021_REVIEW.md)和[仓库约定](AGENTS.md)。

按 A、B、C、D 顺序推进。每批记录修复结论、改动文件、实际测试结果及未覆盖场景。使用隔离数据和本地替身测试，保持系统当前用户配置、AstrBot、Obsidian 和正式 QQ 运行数据独立。提交、推送、覆盖安装及正式发布另行决策。

## A · 群聊权限、凭据与外部素材

- [ ] **A1 群聊工具二审与记忆隔离。** 第一层在本地处理硬禁工具、敏感参数和工具准入，读取执行协议的真实参数 `exec.arguments`。只有明确准入的公共只读查询、联网搜索及当前群可见图片工具可进入第二层。第二层使用配置中的 `groupJudgeProvider / groupJudgeModel`，示例为 `commandcode / deepseek/deepseek-v4.1-flash`。仅明确返回 `ALLOW` 可放行，未配置、超时、取消、失败及含糊结果均拒绝。诊断日志实时记录结论、工具名和脱敏后的原因，限权和日志覆盖硬拦截与模型二审。群聊按真实来源排除 owner 私有记忆，独立于可编辑的关系角色。保留自然回复裁判、私聊配置和群聊允许列表语义。[会话路由](packages/experimental/hoshiori-onebot/src/route.ts) · [群聊裁判](packages/experimental/hoshiori-onebot/src/group-gate.ts) · [主题快照](packages/experimental/xingyao-core/src/snapshot.ts) · [记忆召回](packages/experimental/xingyao-memory/src/recall.ts)
  - 硬拦截覆盖发信工具（`im_send`、`im_reply`、`im_send_file`）、命令与终端、写入编辑类工具，以及凭据路径、API Key、令牌和私人记忆相关参数。
  - 验收使用合成会话、无副作用的假工具、假模型和隔离数据。硬拦截时二审调用数为零，合法只读工具经明确允许后执行，未配置、超时、失败和含糊结果均不执行。通过诊断读回脱敏记录，并核对群聊从未召回 owner 私有记忆。
- [ ] **A2 RAG 凭据归属。** 将凭据绑定到当前供应商及规范化端点。切换时清理旧的直接凭据，使用已有凭据服务或环境变量引用，并为旧 JSON 明文字段提供兼容或迁移路径。配置和向量缓存以活动配置目录为准。用两个合成配置、虚拟密钥和假请求验证凭据不串用、配置回读无明文及两个隔离目录互不影响。[RAG 引擎](packages/experimental/xingyao-memory/src/rag.ts) · [记忆服务](packages/experimental/xingyao-memory/src/index.ts) · [RAG 编辑器](packages/client/ui-settings-general/src/client/xingyao/MemoryRagSection.tsx)
- [ ] **A3 表情包输入与文件读取边界。** 系统提示词只使用代码控制的文案及校验后的类别标识。目录描述留在界面数据层。文件读取使用已索引图片并核对真实位置，覆盖 Windows 文件系统链接与路径规范化的防御性校验。图包根目录跟随活动配置目录。[插件入口](packages/experimental/hoshiori-memes/src/index.ts) · [图包存储](packages/experimental/hoshiori-memes/src/pack-store.ts)

## B · Core 业务状态

- [ ] **B1 压缩热更新。** 让活动预设中的压缩引擎消费同一份宿主策略。保存、重新打开会话和重启 Core 都应使用一致的已保存策略。面板上“已就绪”跟随实际应用结果。通过真实预设装配校验阈值、保留窗口、摘要风格和模型。[记忆策略](packages/experimental/xingyao-memory/src/index.ts) · [标准预设](packages/bundle/web-app/presets/standard.patch.yml) · [压缩引擎](packages/compaction/compaction-basic/src/index.ts)
- [ ] **B2 当轮查询。** 从本轮已认领消息提取查询，在同步记忆快照冻结前提供给检索。先验证首次发言、连续切换话题、群聊范围和关键词回退，再考虑当轮向量等待预算。网络不可用时保留本地关键词召回。[召回入口](packages/experimental/xingyao-memory/src/index.ts) · [Agent 装配](packages/core/agent-loop/src/agent.ts)
- [ ] **B3 模型路由回退与测速。** 删除规则或关闭字段覆盖后恢复应有的用户选择、频道默认值或预设默认值。诊断按正式流协议处理成功、错误、取消、超时与首个文本，以本地流替身覆盖各结局。公开诊断信息避免输出敏感字段。[人格和模型路由](packages/experimental/xingyao-core/src/index.ts) · [诊断](packages/experimental/xingyao-core/src/diagnostics.ts) · [流类型](packages/llm/llm/src/types.ts)
- [ ] **B4 运行一致性。** 接通群聊缓冲长度配置，为裁判调用加超时与取消，按会话管理异步派发和回复归属。核对引用所属会话后再供模型使用，为海马体待处理内容明确定义退出行为。默认工作区复用注册器规则，准备目录失败时仍可启动并选择工作区。[OneBot 适配器](packages/experimental/hoshiori-onebot/src/adapter.ts) · [去抖派发](packages/experimental/hoshiori-onebot/src/chat-rhythm.ts) · [Core 启动](apps/hoshiori-desktop/core.mjs)

## C · 交互与界面

- [ ] **C1 模式切换保留页面和草稿。** 编辑档案、记忆或通信设置时切换模式，页面、字段和焦点应可继续使用。验证会话和调度各自保持工作现场。[窗口导航](packages/client/ui-settings-general/src/client/xingyao/DesktopWorkspaceBar.tsx)
- [ ] **C2 先缩减重复导航。** 诊断窄窗目前叠着两行窗口导航、星瑶分区标签和页内目录。窗口顶行围绕返回与模式切换，详情页只保留一处星瑶分区入口，将较长的页内目录收到内容区。640 px 时优先让日志、列表或当前表单进入首屏。验证档案、记忆、通信与诊断之间往返时的返回位置、键盘焦点和正在编辑的内容。[当前窄窗](.artifacts/hoshiori-v021-review-diagnostics-narrow.png) · [顶部导航](packages/client/ui-settings-general/src/client/xingyao/DesktopWorkspaceBar.tsx) · [分区导航](packages/client/ui-settings-general/src/client/xingyao/XingyaoSpacePage.tsx)
- [ ] **C3 让大厅的角色和操作形成同一构图。** 目前左右两侧分工清楚，但右下的三条入口仍是一块独立列表。保留冷白蓝紫和平面半身，把星瑶名字、当前会话和继续按钮拉近，给档案、记忆和关系更低的视觉权重。对比普通窗口与 640 px 版本，遮掉角色图后仍能辨认主操作。用大标题、位置和留白建立层级，装饰密度随面积缩减。[当前大厅](.artifacts/hoshiori-v021-review-living.png) · [首页组件](packages/client/ui-settings-general/src/client/xingyao/SpaceHome.tsx)
- [ ] **C4 工作台以正在处理的内容决定版面。** 主区呈现下一项任务及其操作。空任务时缩短主区，让创建入口或会话入口靠前。把 Core、QQ 和模块等重复读数并入一条状态区，异常时再展开诊断。验收真实任务、空任务、长标题和 Core 离线的构图，确认切换状态后主操作仍在可预测的位置。[当前工作台](.artifacts/hoshiori-v021-review-operations.png) · [任务摘要](packages/client/ui-schedule/src/client/OperationsSchedule.tsx)
- [ ] **C5 详情页按阅读任务选择版式。** 人格页用档案标题和小幅半身组织内容，编辑器占主要宽度。记忆页以条目列表为入口，在宽窗并排查看详情，在窄窗进入单条后返回原筛选和滚动位置。诊断页把日志或测速结果放在阅读主区，相关状态和筛选放在同一边缘。修复深色选中项对比度，并将新增产品文案移入词典。以同真实数据、同宽度的改前改后截图和键盘操作作为验收。[视觉系统](apps/hoshiori-desktop/VISUAL_SYSTEM.md) · [人格编辑](packages/client/ui-settings-general/src/client/xingyao/IdentityEditorPanel.tsx) · [记忆条目](packages/client/ui-settings-general/src/client/xingyao/MemoryVaultPanel.tsx) · [诊断界面](packages/client/ui-settings-general/src/client/xingyao/DiagnosticsPanel.tsx)

## D · 回归和发布候选

- [ ] 清理四条已变化的 OneBot 测试断言，补实际装配下的权限与消息流回归。修复五项主题规则失败和变更范围内的本地化问题。补表情包在 Host 聚合、源码映射和包分类上的登记。分包执行相关类型检查和构建，再复查桌面依赖闭包。
- [ ] 为待验候选统一版本字段并独立出包，核对安装器和主程序版本。解包测试 Core 及 UI，再记录覆盖安装、托盘恢复／通知／退出、故障恢复和用户数据影响。对照保留本机的 `0.2.0` 与 `0.2.1-visual.3` 安装包。[桌面构建说明](apps/hoshiori-desktop/README.zh.md)
- [ ] 记录真实 QQ、模型和 Embedding 联调仍需的人工条件。历史测试基线为 142 个文件、3107 项测试，隔离复跑留下四条 OneBot 断言失败和五项主题规则失败。复测按当前代码和实际结果填写。[审查测试日志](.artifacts/hoshiori-v021-review-isolated-tests.log)

## E · 产品与运行优化

发布阻断项关闭后，优先验证 E1、E2 和 E3。性能数据使用固定的隔离样本，分别记录候选改动前后的本地耗时、请求量、CPU 和内存。模型与网络用替身测本地开销，真实联调另记端到端耗时。

- [ ] **E1 从首屏直接完成一件事。** 陪伴大厅让“继续对话”和当前会话标题成为同一组操作。工作台主区直接打开所展示的任务详情，进入完整任务目录作为次操作。空任务状态引导到现有手动创建流程。检查常规窗及 640 px 的焦点和操作步数，实操覆盖从大厅续聊、找到下一项任务并暂停、返回原来的页面。与 C2 一起减少重复入口。[陪伴大厅和工作台](packages/client/ui-settings-general/src/client/xingyao/SpaceHome.tsx) · [任务主区](packages/client/ui-schedule/src/client/OperationsSchedule.tsx)
- [ ] **E2 分阶段加载星瑶空间。** 当前首屏最多并发九项读取，主要状态要等共同批次。先用主体身份和运行状态显示可操作大厅，记忆设置、好友、人格库和会话规则在进入对应区时加载。各区独立显示载入与错误状态。用假慢请求验证大厅先可用，并比较冷启动到对话按钮可操作的时间、首屏请求数和返回大厅时的重复请求数。[首屏加载](packages/client/ui-settings-general/src/client/xingyao/XingyaoSpacePage.tsx)
- [ ] **E3 诊断页按可见内容更新。** 当前每 2.5 秒同时拉取日志和遥测，日志请求最多 300 条。按正在查看的栏目订阅或查询，日志以已有记录编号增量更新，避免上一轮还没结束就启动下一轮。窗口隐藏时通过实际 WebView2 验证是否暂停客户端刷新，返回后补齐数据。比较请求次数与响应字节，并确认日志过滤、焦点和 Core 后台任务继续正常。[诊断刷新](packages/client/ui-settings-general/src/client/xingyao/DiagnosticsPanel.tsx) · [日志记录](packages/experimental/xingyao-core/src/diagnostics.ts)
- [ ] **E4 用样本评估记忆检索质量和成本。** 先构造长对话、换话题、相似记忆和群聊隔离样本，记录命中、误召回及检索耗时。当前召回对可见记录逐条评分并全排序，向量缓存保存时重写整文件。若测得明显瓶颈，再按内容版本复用词项、在授权范围内缩小候选集，或合并向量缓存写入。验收排序稳定性、隔离、退出持久性和断网回退。[记忆排序](packages/experimental/xingyao-memory/src/recall.ts) · [向量缓存](packages/experimental/xingyao-memory/src/rag.ts)
- [ ] **E5 把设置结果带回使用现场。** 在会话里以简洁入口显示实际采用的人格、模型及来源，提供回到对应规则的路径。在记忆整理中分别显示已保存的策略、当前会话实际使用的策略和运行限制。验收全局、分渠道、单会话覆盖及清除覆盖后，界面读数与下一轮真实选择一致。[会话路由界面](packages/client/ui-settings-general/src/client/xingyao/SessionRoutesSection.tsx) · [记忆设置](packages/client/ui-settings-general/src/client/xingyao/MemorySettingsPanel.tsx)

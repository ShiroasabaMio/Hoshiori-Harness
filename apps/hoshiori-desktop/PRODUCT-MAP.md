# Hoshiori 项目地图

## 软件是怎么工作的

- **桌面壳**负责打开窗口、启动 Core 和管理托盘。桌面的对话、诊断、设置都是 Core 提供的界面。 [桌面启动与打包](README.zh.md) · [Core 入口](core.mjs)
- **星瑶 Core**负责人格、关系、记忆与会话中的模型选择。桌面和 QQ 都向 Core 取这些信息。 [星瑶 Core](../../packages/experimental/xingyao-core/README.zh.md) · [长期记忆](../../packages/experimental/xingyao-memory/README.zh.md)
- **QQ 通道**接收 SnowLuma 发来的消息，决定要不要交给 Agent。Agent 完成后，QQ 通道通过 IM 服务发送，并记录协议端返回的结果。 [QQ 设置](../../packages/experimental/hoshiori-onebot/SETTINGS_API.md) · [发送与回执](../../packages/experimental/im/src/send.ts)
- **产品界面**集中在 Hoshiori 前端包，使用宿主现成的会话、模型与工具功能。产品启用哪些模块，由 Hoshiori 自己的组合文件声明。 [产品前端](../../packages/client/ui-hoshiori/src/client/index.ts) · [产品组合](../../packages/bundle/hoshiori-app/cordis.patch.yml)

## 常用功能去哪找

| 我想做什么 | 界面入口 | 数据与规则的归属 |
| --- | --- | --- |
| 调模型、超时和重试 | 设置 → 模型 → 高级设置 | 当前 profile 的模型配置 |
| 改星瑶人设 | 星瑶大厅 → 主体档案 | 星瑶 Core 人格预设 |
| 指定某个好友或群用哪个模型和人格 | 星瑶大厅 → 主体档案里的会话覆盖 | Core 会话覆盖。指定会话和好友、群的规则优先于渠道默认值 |
| 看记忆、搜索或编辑记忆 | 星瑶大厅 → 记忆库 | Core 统一记忆。桌面和 QQ 通过权限使用 |
| 改 QQ 白名单和群聊唤醒 | 星瑶大厅 → 通信 → 展开好友与权限、聊天气质与群聊 | QQ 通道设置。SnowLuma 管连接，Hoshiori 管准入和回复 |
| 查模型慢、连接失败、QQ 没回 | 星瑶大厅 → 诊断与日志 | Core 日志、模型测速和用量统计。QQ 消息追踪归 QQ 通道，记录当前进程见到的最近消息 |
| 暂停一个 QQ 会话、设给主人私聊的提醒 | 诊断与日志 → QQ 消息追踪 → 选中好友或群 → 展开会话设置或 QQ 提醒 | 暂停属于 QQ 通道设置。私聊提醒保存在当前 profile，发送结果由 IM 回执确认 |
| 换电脑或重装时恢复数据 | 退出 Core 后运行桌面数据备份 | 加密的 profile 备份，恢复到新目录。保留凭据与部分 QQ 设置需显式纳入凭据文件 |
| 安排一个桌面任务 | 任务调度 | Core 调度记录。桌面任务的成功状态表示送进了 Core 会话 |

## 当前交付怎么看

- 产品版本以 Windows 安装器与桌面包标记为准。源码、构建产物、安装器和已安装版本可能处在不同进度。 [版本更新记录](../../CHANGELOG.md)
- 隔离 QQ 验收对应模拟的 OneBot、真实本地 Core 和测试模型。实际 QQ 送达需要另做真人验收。
- 下一版范围是 QQ 消息追踪、按会话设置、给主人私聊的定时提醒、QQ 图片与文件、备份恢复。只有跑通的功能才进入更新记录的已完成条目。AstrBot 插件兼容留待后续。

每次增加、移动或删除按钮时，更新表里的入口；每次改变数据归属或默认规则时，更新对应的说明。交付时把版本号和验收结果放在一起，方便确认现在用的是哪套行为。

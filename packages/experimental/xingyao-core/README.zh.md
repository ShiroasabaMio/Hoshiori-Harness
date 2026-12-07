---
description: "持久化星瑶的身份，并将消息与渠道上的关系人关联。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-xingyao-core

[English](README.md) | 中文

## 概要

可以编辑星瑶的身份，并将外部渠道地址绑定到关系人。重启后仍可读取身份和绑定。同轮提示词刷新和重试复用一份冻结的关系上下文。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制和待完成工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用此包

在具备 Agent、会话、系统提示词和存储域服务的组合中挂载此服务。挂载 Host Connection 后，所有者可在 `/api/hoshiori/xingyao/` 下读取 `status`，以及读写 `identity` 和 `relations`。写入时使用 JSON，传入可编辑的身份字段或单条关系绑定。

所有者接口 `POST /api/hoshiori/xingyao/api-ping` 测量最多十组提供商与模型的首字和总耗时。省略 `timeoutMs` 时默认 60 秒，可传入 1000 至 600000 的整数设置单个目标的超时，传入 0 则关闭探测计时器。关闭或取消请求会中断进行中的模型流。

<a id="understand-the-implementation"></a>
## 了解实现

`GET /api/hoshiori/xingyao/module-usage` 返回当前配置中各 Hoshiori 模块的插件构建产物与数据文件字节数。只读结果缓存 30 秒。测量不完整时，返回已计入的字节数和 `complete: false`。

`GET` 和 `POST /api/hoshiori/xingyao/module-layout` 读取和替换所有者的磁贴顺序与手动尺寸。桌面 Core 重启并绑定新地址后仍可恢复布局。

<details>
<summary>实现</summary>

v1 域 `xingyao_identity` 与 `xingyao_relations` 独立存储助理身份和渠道绑定。每条绑定由渠道、账号和外部用户标识。多个绑定可共享同一关系 ID。[轮次管理器](src/snapshot.ts) 在冻结快照后继续检查消息认领，因此后续冲突仍会阻止进入下一步。完成摘要同时保留原始快照和最终冲突标记。

</details>

<a id="model-experience"></a>
## 模型体验

### 助理身份与关系上下文

#### 模型看到的内容

系统提示词包含助理的名称、人格、价值观、语言风格和工程护栏。必需的运行时上下文包含已解析的关系和模块的同步投射。缺少来源证据的轮次会显示 `关系主体：未知`。

#### Token 成本

当前身份包含五个可编辑文本字段。运行时上下文的大小由关系人名称和已注册模块的输出决定。

#### KV Cache 影响

身份编辑可能在后续轮次改变系统提示词 token。关系上下文或模块投射变化时，运行时上下文可追加到会话并延长可复用前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制和待完成工作

- 渠道适配器在消息认领前提供归属。服务将无归属的认领视为未知。
- 认知模块可声明定时钩子，由调度器调用。

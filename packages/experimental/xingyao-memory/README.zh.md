---
description: "按关系存储和召回星瑶的长期记忆。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-xingyao-memory

[English](README.md) | 中文

## 概要

星瑶在每轮对话中按可见范围召回已保存的事实、偏好与事件。关系已识别且该轮完成时，记忆模块也可以学习用户的显式陈述。

## 目录

- [管理记忆](#manage-memories)
- [了解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制和待完成工作](#known-limitations-and-deferred-work)

<a id="manage-memories"></a>
## 管理记忆

将 `XingyaoMemoryService` 与 Xingyao Core、会话和已配置的存储域一起挂载。挂载 Host Connection 后，所有者可在 `/api/hoshiori/xingyao/memories` 管理记录。

| 方法 | 请求与结果 |
| --- | --- |
| GET | 按 `scope`、`relationId`、`kind` 或 `q` 筛选记录。文本搜索匹配正文和标签。设置 `includeArchived=true` 可同时查看已归档记录。 |
| POST | 发送含 `kind`、`scope` 和 `content` 的 JSON。关系范围需要提供 `relationId`。提供已有记录的 `id` 可更新正文和可见范围。省略的元数据保留原值。 |
| DELETE | 通过 `?id=` 归档并返回已有记录。后续 POST 设置 `archived: false` 可恢复该记录。 |

响应使用 `Cache-Control: no-store`，返回 `{ ok: true, data }` 或 `{ ok: false, error: { code, message, field } }`。

<a id="understand-the-implementation"></a>
## 了解实现

`xingyao_memory` 存储域持久化版本为 1 的记录和归档状态。默认提取器按固定规则识别中英文显式记忆陈述，跳过身份未知、归属冲突、未完成或未组装提示词的轮次。自动记忆归入所有者或当前关系的范围，并在同一可见范围内与活跃及归档记录按规范化文本去重。可通过 `setExtractor` 注册受信任的自定义提取器。

<a id="model-experience"></a>
## 模型体验

### 长期记忆召回

#### 模型看到的内容

所有身份均可召回全局记录。所有者还可召回所有者记录。已识别主体可召回关系 ID 与自身一致的关系记录。可见范围取决于 Xingyao Core 提供的轮次快照。召回会排除归档记录。

#### Token 成本

运行时上下文最多包含 12 条记忆与 1600 个字符，按重要性和最近更新时间排序。超过剩余字符预算的条目会被跳过。

#### KV Cache 影响

同轮提示词刷新复用已冻结的召回上下文。后续轮次选中的记忆发生变化时，会话可能追加更新后的运行时上下文。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制和待完成工作

需要隔离先前的私密上下文时，请为不同关系使用各自的会话。模块依据轮次快照过滤本次召回。会话历史可能保留先前的提示词上下文与回复。

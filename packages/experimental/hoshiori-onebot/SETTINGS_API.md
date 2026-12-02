# Hoshiori OneBot 11 设置 API

## 接入方式

以下路由使用当前 DSH 宿主的同源 `/api` 和已认证的 owner 会话。Web UI 使用相对 URL 和现有宿主登录会话。OneBot Bearer Token 仅用于 SnowLuma 接入反向 WebSocket。配置插件在 profile 中挂载后，即使 Adapter 禁用或端口绑定失败，设置路由仍可访问。未挂载插件的 profile 没有这些路由。

每条路径均以 `/api/hoshiori/onebot` 开头。`POST` 请求使用 `Content-Type: application/json`，端点接受最多 32 KiB 采用 UTF-8 编码的请求体。响应包含 `Cache-Control: no-store`。

| 方法 | 完整路径 | 请求 | `data` |
| --- | --- | --- | --- |
| GET | `/api/hoshiori/onebot/config` | — | `ConfigView` |
| POST | `/api/hoshiori/onebot/config` | `{ expectedRevision, config, token? }` | 保存后的 `ConfigView` |
| GET | `/api/hoshiori/onebot/status` | — | `RuntimeStatus` |
| GET | `/api/hoshiori/onebot/friends` | — | `{ revision, allowUserIds, runtime }` |
| POST | `/api/hoshiori/onebot/friends` | `{ expectedRevision, operation, userId }` | `{ revision, allowUserIds, runtime }` |
| GET | `/api/hoshiori/onebot/profiles` | — | `{ profiles: [{ id, active, editable }] }` |
| GET | `/api/hoshiori/onebot/presets` | — | `{ profile, presets: [{ id, name, available }] }` |
| GET | `/api/hoshiori/onebot/models` | 可选 `?provider=<id>` | `{ profile, providers: [{ id, name }], provider, models: [{ provider, id, name, acceptsText }] }` |
| POST | `/api/hoshiori/onebot/working-directory` | `{ workingDirectory }` | `{ valid: true }` |
| POST | `/api/hoshiori/onebot/validate` | `{ config, token? }` | `{ valid: true }` |
| GET | `/api/hoshiori/onebot/snowluma` | — | `{ revision, tokenPlaceholder, networks: { wsClients: [entry] } }` |

成功返回 HTTP 200 和 `{ "ok": true, "data": ... }`。业务错误返回 `{ "ok": false, "error": { "code": "...", "message": "...", "field": null } }`。`field` 是点分隔字段名或 `null`。宿主可能先返回 401、403、404 或自身的请求大小错误，前端应处理非 JSON 响应。未识别的方法由宿主处理。路由使用现有认证及 Host/Origin 检查。

## 配置 Schema

| 字段 | 类型和取值 | 初始值 |
| --- | --- | --- |
| `connection.enabled` | boolean | 新安装 `false`。已填 Self-ID 和旧 Token 的启动配置延用启用状态，显式 `enabled` 优先 |
| `connection.host` | `"127.0.0.1"` 或 `"::1"` | `"127.0.0.1"` |
| `connection.port` | 1–65535 的整数，保留端口 6199 除外 | `6200` |
| `connection.websocketPath` | 以 `/` 开头，支持 ASCII 字母、数字、下划线、连字符和单个 `/`，最长 256 字符 | `"/hoshiori/onebot"` |
| `connection.selfId` | QQ 账户的正十进制字符串，最多 20 位，无前导零，或 `null` | `null` |
| `accessControl.allowUserIds` | 同上述规则的 QQ 字符串数组，最多 512 个，元素唯一。响应按字符串排序 | `[]`，拒绝全部好友 |
| `accessControl.privateMessageEnabled` | boolean | `true` |
| `accessControl.groupMessageEnabled` | 当前构建仅接受 `false` | `false` |
| `accessControl.groupTemporaryMessageEnabled` | 当前构建仅接受 `false` | `false` |
| `agentBinding.profile` | 当前宿主的 profile ID | 当前 profile |
| `agentBinding.preset` | 当前 profile 的可用 preset ID，或 `null` | `null` |
| `agentBinding.provider` | DSH 已注册的 provider ID，或 `null` | `null` |
| `agentBinding.model` | provider 通告的文本模型 ID，或 `null` | `null` |
| `agentBinding.workingDirectory` | 宿主上存在的绝对目录，或 `null`。Windows 接受驱动器绝对路径 | `null` |

写入时完整提交上述字段，未知键会被拒绝。启用 Adapter 需要 Self-ID、Token、preset、provider、model 和目录。禁用时可保存未完成的绑定，但给出的目录仍须有效。校验端点复用保存校验，无持久化写入，无端口探测。`GET /models` 省略 `provider` 时返回 provider 列表、`provider: null` 和 `models: []`。`acceptsText` 为 `false` 的模型不可选。`available` 为 `false` 的 preset 不可选。profiles 列出有 profile 清单的本机目录及当前 profile，仅 `editable: true` 的当前 profile 接受写入。切换 profile 由 DSH 启动配置处理。

`POST /friends` 的 `operation` 是 `"add"` 或 `"remove"`，`userId` 必须为字符串。增删复用同一配置记录的 revision，重复添加或删除不存在的 ID 在记录已建立时保持 revision。名单一次生效到 Adapter 和 IM Host。群聊和群临时会话仍可被协议层识别，当前在 Agent Intake 前忽略。前端使用 `supportedSources` 禁用未实现的开关。

## 请求与响应样例

`POST /api/hoshiori/onebot/config`。`token` 字段为演示值，部署时使用单独生成的高熵随机值。

```json
{
  "expectedRevision": 0,
  "config": {
    "connection": { "enabled": true, "host": "127.0.0.1", "port": 6200, "websocketPath": "/hoshiori/onebot", "selfId": "123456789" },
    "accessControl": { "allowUserIds": ["987654321"], "privateMessageEnabled": true, "groupMessageEnabled": false, "groupTemporaryMessageEnabled": false },
    "agentBinding": { "profile": "hoshiori-web", "preset": "hoshiori-qq", "provider": "deepseek", "model": "example-text-model", "workingDirectory": "E:/Hoshiori-QQ" }
  },
  "token": "EXAMPLE_ONLY_REPLACE_WITH_RANDOM_TOKEN"
}
```

`GET /config` 在首次启用配置成功保存、宿主尚未重新加载时返回以下形状。`POST /config` 返回同一形状。

```json
{
  "ok": true,
  "data": {
    "config": {
      "connection": { "enabled": true, "host": "127.0.0.1", "port": 6200, "websocketPath": "/hoshiori/onebot", "selfId": "123456789" },
      "accessControl": { "allowUserIds": ["987654321"], "privateMessageEnabled": true, "groupMessageEnabled": false, "groupTemporaryMessageEnabled": false },
      "agentBinding": { "profile": "hoshiori-web", "preset": "hoshiori-qq", "provider": "deepseek", "model": "example-text-model", "workingDirectory": "E:/Hoshiori-QQ" }
    },
    "revision": 1,
    "authentication": { "mode": "bearer", "selfIdHeader": "X-Self-ID", "clientRole": "Universal", "token": { "configured": true, "source": "managed" } },
    "supportedSources": { "privateMessage": true, "groupMessage": false, "groupTemporaryMessage": false },
    "runtime": {
      "state": "disabled",
      "enabled": false,
      "listening": false,
      "connected": false,
      "selfId": null,
      "lastMessageAt": null,
      "recentError": null,
      "savedRevision": 1,
      "appliedRevision": 0,
      "appliedConfig": {
        "connection": { "enabled": false, "host": "127.0.0.1", "port": 6200, "websocketPath": "/hoshiori/onebot", "selfId": null },
        "accessControl": { "allowUserIds": [], "privateMessageEnabled": true, "groupMessageEnabled": false, "groupTemporaryMessageEnabled": false },
        "agentBinding": { "profile": "hoshiori-web", "preset": null, "provider": null, "model": null, "workingDirectory": null }
      },
      "restartRequired": true
    }
  }
}
```

`POST /friends` 示例。

```json
{ "expectedRevision": 1, "operation": "remove", "userId": "987654321" }
```

`POST /working-directory` 请求和成功响应。

```json
{ "workingDirectory": "E:/Hoshiori-QQ" }
```

```json
{ "ok": true, "data": { "valid": true } }
```

并发写入冲突示例。

```json
{
  "ok": false,
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "Reload the current configuration before retrying.",
    "field": "expectedRevision"
  }
}
```

## 保存和应用

- `revision` 从启动配置的 `0` 起步。第一次写入建立持久记录，之后有变化的写入递增。配置和 Token 校验值同属一个 DSH 凭据记录，使用凭据服务持锁并原子替换。保存返回新快照。遇到 `REVISION_CONFLICT` 时重新读取，再让用户核对改动。
- 配置和名单的所有更改在该 profile 的 OneBot 插件重新加载或主进程重启时一起生效。包括禁用、名单撤销和 Token 轮换。应用前，已启动的监听沿用 `appliedConfig` 和已加载的凭据。需要立即撤销时由操作者安排重新加载。已获准并持久化的旧 IM 投递继续遵循 DSH 的恢复规则。
- `restartRequired` 比较已保存设置与已加载设置。配置改回已加载值后可返回 `false`，此时两个 revision 仍可能不同。连接状态由 WebSocket 独立更新，前端可轮询 `GET /status`。
- 更改绑定配置保留已有 QQ Session ID。正常新消息会由 OneBot 路由把新绑定配置交给 IM Host。更换机器人 Self-ID 使用独立的会话键。已有 IM Source ID 应在迁移时保留。

`RuntimeStatus.state` 采用以下枚举。

| 值 | 含义 |
| --- | --- |
| `disabled` | 插件已加载禁用配置 |
| `listening` | 正在监听，当前没有通过认证的 SnowLuma 连接 |
| `connected` | 有通过鉴权且处于 OPEN 状态的反向 WS 连接 |
| `error` | 启动失败，或已启用但监听已失效 |

`enabled` 表示进程启动时加载或尝试加载的开关。`listening`、`connected` 是即时布尔状态。`selfId` 是有效连接的 Self-ID，无连接时为 `null`。`lastMessageAt` 是本进程最近收到来自已鉴权连接且 Self-ID 相符的 OneBot `message` 帧时间，ISO 8601 UTC 字符串或 `null`。它可包含过滤掉的帧。`appliedRevision` 和 `appliedConfig` 在启动失败时均为 `null`。`savedRevision` 在存储无法读取时为 `null`，状态接口仍报告当前连接。`recentError` 为 `null` 或 `{ code, message, at }`，其中 `at` 是 ISO 8601 UTC 时间，代码为 `LISTEN_FAILED`、`STARTUP_FAILED` 或 `TRANSPORT_WARNING`。

## Token 约定

`token` 是可省略的只写字段。提供 16–256 个可打印非空格 ASCII 字符以设置或轮换。留空输入的 UI 应省略字段以保留现有值。读取接口仅返回 `configured` 和 `source`。`source` 为 `unset`、`legacy` 或 `managed`。旧 `config.accessToken` 和 `HOSHIORI_ONEBOT_TOKEN` 提供启动回退，已有 YAML 字段优先于环境变量。托管 Token 优先于旧值。托管写入只保存用于比对握手的不可回读校验值，前端不保留 Token 输入，也不写入日志或本地存储。浏览器通过现有 owner 会话提交轮换。

## SnowLuma 导出

`GET /snowluma` 以已保存配置生成片段。IPv6 地址自动加方括号。复制 `networks.wsClients[0]` 到对应帐号的 `networks.wsClients` 数组，保留已有条目。操作者在 SnowLuma 中填写与已保存设置相同的 Token。部署前核对正在运行的旧版 SnowLuma。

```json
{
  "ok": true,
  "data": {
    "revision": 1,
    "tokenPlaceholder": "REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN",
    "networks": {
      "wsClients": [
        {
          "name": "hoshiori-onebot",
          "enabled": true,
          "url": "ws://127.0.0.1:6200/hoshiori/onebot",
          "role": "Universal",
          "accessToken": "REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN",
          "messageFormat": "array",
          "reportSelfMessage": false,
          "reconnectIntervalMs": 5000
        }
      ]
    }
  }
}
```

## 错误码

| HTTP | Code | 前端处理 |
| --- | --- | --- |
| 400 | `INVALID_INPUT` | 标记请求字段，`token` 输入只提示格式要求 |
| 400 | `INVALID_JSON` | 检查请求序列化 |
| 400 | `INVALID_WORKING_DIRECTORY` | 更换宿主上的绝对目录 |
| 400 | `UNKNOWN_PROVIDER` | 刷新 provider 列表 |
| 409 | `REVISION_CONFLICT` | 重读配置并核对编辑 |
| 413 | `BODY_TOO_LARGE` | 缩小请求体 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 使用 JSON 内容类型 |
| 422 | `UNSUPPORTED_SOURCE` | 关闭对应开关 |
| 422 | `PROFILE_MISMATCH` | 在目标 profile 的宿主内打开设置 |
| 422 | `REQUIRED_FIELD` | 补齐启用所需字段 |
| 422 | `TOKEN_REQUIRED` | 首次启用时提交 Token |
| 422 | `UNKNOWN_PRESET` | 刷新并选择可用 preset |
| 422 | `UNKNOWN_MODEL` | 刷新并选择 provider 通告的文本模型 |
| 500 | `STORAGE_INVALID` | 保留当前运行状态，检查本地凭据记录 |
| 503 | `CATALOG_UNAVAILABLE` | 检查 DSH 对应注册表后重试 |
| 503 | `SETTINGS_UNAVAILABLE` | 检查 DSH 存储与宿主服务后重读 |

## 部署与迁移

1. 在具有 DSH owner Web API、`credentials`、`agentPresets`、`llm`、Satori 和 IM Host 的目标 profile 中保留 OneBot 插件行及其依赖。新部署可从空配置 `config: {}` 开始，再通过 API 填写。维持 `im.config.defaultDispatch` 未设置。
2. 旧部署首次读取时使用原有 Cordis 行中的端口、路径、好友名单和 Agent 绑定作为 revision `0`。API 首次保存后该 profile 的配置以 DSH 凭据记录为准。默认文件是 `$DSH_HOME/.credentials.yaml`，自定义 credentials-local 路径同样受支持。记录以 profile 目录为标识。移动 profile 后需要重新建立配置。无需编辑该文件。
3. 确认首次保存和托管 Token 后，可以从 Cordis 启动行移除重复的业务字段和旧 `accessToken`，再按需移除环境变量。保留已有的 `sources.friend.imSourceId` 以维持历史 IM 来源标识。静态 `im.sources[]` 的 OneBot 好友行可移除，其他机器人的规则和 IM 存储参数保留。旧 ACL 会由 OneBot 的有效名单覆盖。
4. Gemini 接入时先从 `GET /config` 初始化表单并保留 revision，再加载 Profile、Preset 和模型目录。对支持的操作提交上述 JSON。保存后使用 `runtime` 显示待应用状态，轮询状态以确认监听和连接。SnowLuma 片段与 Token 输入分别处理。

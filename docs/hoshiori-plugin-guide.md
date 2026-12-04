# Hoshiori 插件开发指南

Hoshiori（星织）基于 [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) 的 [Cordis](https://github.com/cordiverse/cordis) 插件化内核构建。本文说明 Hoshiori 插件与原生 DSH 插件的关系、插件管理入口，以及如何从零编写、注册、调试并打包一个可插拔的 Hoshiori 插件。

---

## 1. 与 DSH 插件的关系

- **底层完全兼容**：Hoshiori 使用与 DSH 相同的 Cordis 生命周期、依赖注入（`ctx.inject`）与配置补丁（`cordis.patch.yml`）机制。**所有标准 DSH 插件都可以直接安装到 Hoshiori 中使用。**
- **Hoshiori 专属扩展能力**：在标准 DSH 服务之外，Hoshiori 额外暴露了星瑶陪伴与多渠道相关的专属服务槽位（如主体档案、统一记忆库、表情包与协议端管理）。面向 Hoshiori 编写的插件可以按需联动这些服务，而不破坏与 DSH 核心的解耦。

### 插件管理入口

| 入口 | 作用 |
| --- | --- |
| 左侧边栏 → **插件** | 浏览、安装、启用/停用和配置通用 DSH 插件及外部 npm 插件 |
| 星瑶空间 → **认知模块** | 查看星瑶专属模块与 Core 当前已挂载的运行状态 |
| `~/.hoshiori/profiles/web/cordis.patch.yml` | 本机用户级插件启停与配置覆盖文件（不会随源码更新被覆盖） |

---

## 2. 推荐参考的现成插件

仓库中已有两个结构干净、零强耦合的独立插件可直接作为模板对照：

- **表情包插件**：`packages/experimental/hoshiori-memes/`（展示提示词注入 + HTTP API + 静态资源边界校验 + 前端面板）
- **协议端侦测与拉起插件**：`packages/experimental/hoshiori-onebot-bridge/`（展示本地配置持久化 + 本机端口/进程探测 + 脱离会话拉起 + 前端面板）

---

## 3. 从零编写一个 Hoshiori 插件

### 3.1 目录结构

在 `packages/experimental/<plugin-name>/` 下新建目录：

```text
packages/experimental/hoshiori-my-plugin/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts      # Cordis Service 入口
│   └── api.ts        # （可选）注册 /api/hoshiori/... HTTP 接口
└── tests/
    └── my-plugin.spec.ts
```

### 3.2 `package.json` 模板

```json
{
  "name": "@deepseek-ai/dsh-hoshiori-my-plugin",
  "description": "Custom Hoshiori plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/types/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./src/*": "./src/*",
    "./package.json": "./package.json"
  },
  "license": "MIT",
  "peerDependencies": {
    "@deepseek-ai/cordis": "workspace:~",
    "@deepseek-ai/dsh-client-connection": "workspace:*"
  },
  "peerDependenciesMeta": {
    "@deepseek-ai/dsh-client-connection": {
      "optional": true
    }
  },
  "dependencies": {
    "zod": "^4.3.6"
  }
}
```

### 3.3 `tsconfig.json` 模板

```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "lib/types"
  },
  "include": ["src"],
  "references": [
    { "path": "../../../vendor/cordis" },
    { "path": "../../client/connection/tsconfig.host.json" }
  ]
}
```

### 3.4 `src/index.ts` 最小可运行骨架

```ts
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'

export interface MyPluginStatus {
  readonly ok: boolean
  readonly message: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hoshioriMyPlugin: HoshioriMyPluginService
  }
}

export default class HoshioriMyPluginService extends Service {
  static inject: string[] = []

  constructor(ctx: Context) {
    super(ctx, 'hoshioriMyPlugin')
  }

  protected async [Service.init](): Promise<void> {
    // 1. 挂载 HTTP API（供前端页面或本机调用）
    this.ctx.inject(['connection'], (scoped) => {
      scoped.connection.fetch.register({
        path: '/api/hoshiori/my-plugin/status',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: () => Response.json({ ok: true, data: this.getStatus() }),
      })
    })

    // 2. （可选）往系统提示词注入片段
    this.ctx.inject(['systemPrompt'], (scoped) => {
      scoped.systemPrompt.section({
        name: 'hoshiori:my-plugin',
        order: 75,
        interpolate: false,
        text: () => '',
      })
    })
  }

  getStatus(): MyPluginStatus {
    return Object.freeze({ ok: true, message: 'ready' })
  }
}
```

---

## 4. 注册与启用插件

### 方式 A：作为内置插件集成到 Hoshiori（含桌面安装包）

修改以下 3 个文件后运行 `pnpm install --prefer-offline`：

1. **`tsconfig.host.json`**：在 `references` 中加入：
   ```json
   { "path": "./packages/experimental/hoshiori-my-plugin" }
   ```
2. **`packages/bundle/web-app/package.json`**：在 `dependencies` 中加入：
   ```json
   "@deepseek-ai/dsh-hoshiori-my-plugin": "workspace:*"
   ```
3. **`packages/bundle/web-app/cordis.patch.yml`**：在 `insert` 列表中加入：
   ```yaml
   - id: hoshiori-my-plugin
     name: '@deepseek-ai/dsh-hoshiori-my-plugin'
   ```

### 方式 B：仅在本机用户配置中挂载（无需修改仓库）

直接在 `~/.hoshiori/profiles/web/cordis.patch.yml` 中追加（或通过左侧「插件」页面安装外部 npm 包）：

```yaml
- insert:
    - id: hoshiori-my-plugin
      name: '@deepseek-ai/dsh-hoshiori-my-plugin'
      config: {}
```

---

## 5. Hoshiori 常用服务槽位速查

| 服务名 | 用途 | 典型用法 |
| --- | --- | --- |
| `connection` | 注册本机 HTTP API（自动受会话鉴权保护） | `scoped.connection.fetch.register({ path, methods, fetch })` |
| `systemPrompt` | 向星瑶每轮系统提示词追加有序段落 | `scoped.systemPrompt.section({ name, order, text })` |
| `tools` | 注册新工具或查询当前可用工具列表 | `scoped.tools.list()` / 注册工具定义 |
| `xingyao` | 星瑶主体档案、关系绑定、人格预设与认知模块 | `scoped.xingyao.registerModule({ name, project, absorb })` |
| `xingyaoMemory` | 统一权威记忆库查询与保存（按 `owner`/`global`/`relation` 隔离） | `ctx.get('xingyaoMemory')` |
| `hoshioriMemes` | 独立表情包抽取与图包管理 | `ctx.get('hoshioriMemes')` |
| `hoshioriOneBotBridge` | 可替换 OneBot 协议端侦测与一键拉起 | `ctx.get('hoshioriOneBotBridge')` |
| `im` / `sessions` | IM 会话路由、消息收发与会话事件流 | `ctx.on('session/event', ...)` |

---

## 6. 为插件添加前端界面

1. 在 `packages/client/ui-settings-general/src/client/` 下新增 React 组件（例如 `ProtocolBridgePanel.tsx`），通过 `fetch('/api/hoshiori/my-plugin/...')` 与后端插件通信。
2. 样式直接复用 `CommunicationChannels.module.css` 或 `XingyaoSpace.module.css` 中的语义主题变量，确保同时兼容「陪伴模式（星昼）」和「工作模式（星夜）」。
3. 组件在后端插件未启用（返回 `404`）时应静默降级返回 `null`，保证前端在任意插件组合下都不会报错。
4. 本地热更新调试：
   ```sh
   pnpm run dev:web
   ```

---

## 7. 测试、检查与常见避坑

### 单元测试

在 `tests/*.spec.ts` 中使用 `vitest` 启动轻量 Cordis 上下文：

```ts
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import HoshioriMyPluginService from '../src/index.ts'

describe('HoshioriMyPluginService', () => {
  it('boots and responds', async () => {
    const ctx = new Context()
    await ctx.plugin(HoshioriMyPluginService)
    try {
      expect(ctx.get('hoshioriMyPlugin')?.getStatus().ok).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
```

运行测试与全仓类型检查：

```sh
pnpm vitest run packages/experimental/hoshiori-my-plugin/tests/
pnpm run typecheck
```

### 常见避坑清单

1. **公开方法必须写显式类型标注**：导出类/函数的所有公开参数（尤其是带默认值的参数，如 `limit: number = 60`）与返回值都必须显式标注类型，否则全仓 `Host Typert` 检查会报错。
2. **跨插件采用可选联动**：通过 `ctx.get('serviceName')` 获取其他插件并做空值判断，不要强耦合；不要直接访问 `ctx.root`（Cordis 严格注入模式下会抛错）。
3. **工具白名单需与已注册工具求交集**：调用 `tools.restrict()` 时只传入 `ctx.tools.list()` 中实际存在的工具名，否则会抛出未知工具错误。
4. **日志脱敏与本地排查**：所有通过 `ctx.logger` 输出的日志会自动脱敏并实时镜像到 `~/.hoshiori/logs/runtime-latest.log`（超过 2 MB 自动轮转），不要在日志中打印明文 Token 或 API Key。
5. **打包桌面安装包**：确认测试和 `pnpm run typecheck` 通过后，执行 `pnpm run build` 与 `pnpm --filter @deepseek-ai/hoshiori-desktop bundle` 生成 Windows NSIS 安装包。

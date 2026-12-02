# Hoshiori Design System Specification (星织设计体系规范)

> **地位**：Hoshiori 独立产品的原生基础设计体系规范（P0）。所有新建与重构的 UI 组件、应用骨架与业务页面必须遵循本规范，不再以 DSH 主题补丁或 CSS 覆盖层方式迭代。

---

## 1. 设计理念与产品气质

Hoshiori（星织）是一款**独立认知型 Agent 产品**。其界面不是「代码工具的换肤」，而是兼具**冷静工程精度**与**星穹陪伴温度**的原生工作空间：

- **清晰克制的层次**：用柔和的薰衣草/星夜微偏中性色区分画布、容器与浮层，避免高饱和纯色堆叠。
- **语义先行，禁止硬编码**：任何功能组件与页面均不得直接写死颜色字面量或引用 Primitive 色阶，一律消费 Semantic Token。
- **双主题一等公民**：**Starlight Day（星昼 / Light）** 与 **Starlight Night（星夜 / Dark）** 共享同一套语义命名与对比度标准，通过 `body[data-ho-theme="light" | "dark"]` 切换。
- **克制而有反馈的动效**：统一采用 `cubic-bezier(0.22, 0.7, 0.3, 1)` 星轨缓动曲线，并完整尊重 `prefers-reduced-motion: reduce`。

---

## 2. 三层 Token 架构

Token 源码位于 `packages/client/ui-theme/src/styles/tokens/`，按依赖方向严格单向流动：

```text
Layer 1: Primitives (tokens/primitives.css)
   │  色阶、间距、圆角、字号、字重、行高、动效、层级
   ▼
Layer 2: Semantics (tokens/semantic.css)
   │  明暗主题语义映射：背景、文字、强调色、边框、状态色、阴影、星轨材质
   ▼
Layer 3: Native Components & Legacy Bridge
   ├─ Hoshiori 原生组件直接消费 Layer 2 (`--ho-*`)
   └─ 迁移期 `design-platform.css` / `base.css` 将 `--dsw-*` / `--ds-*` 桥接到 `--ho-*`
```

> **静态守卫规则**：`packages/client/ui-theme/tests/color-tokens.client.spec.ts` 与 `hoshiori-tokens.client.spec.ts` 禁止业务组件直接引用 `--ho-color-*` 或 `--dsw-static-*` 原始色阶，强制通过语义层消费。

---

## 3. Layer 1 — Primitive Tokens (`tokens/primitives.css`)

### 3.1 色彩原语 (`--ho-color-*`)
- **Iris 品牌紫蓝主色**：`--ho-color-iris-50` ~ `--ho-color-iris-900`（主锚点 `500: rgb(139, 120, 214)`、`600: rgb(115, 94, 199)`）
- **Sky 星光辅助蓝**：`--ho-color-sky-50` ~ `--ho-color-sky-950`
- **Teal 星青（成功）**：`--ho-color-teal-100` / `400` / `500` / `900`
- **Amber 暖琥珀（警告）**：`--ho-color-amber-100` / `400` / `500` / `600` / `900`
- **Crimson 玫瑰绯（危险/错误）**：`--ho-color-crimson-50` / `100` / `400` / `500` / `600` / `900`
- **Rose / Gold 星尘点缀**：`--ho-color-rose-300`、`--ho-color-gold-300`
- **Neutral 薰衣草微偏中性色**：`--ho-color-neutral-0` ~ `--ho-color-neutral-1000`
- **Slate / Bluish 面板冷中性色**：`--ho-color-slate-0` ~ `--ho-color-slate-1000`

### 3.2 空间间距 (`--ho-space-*`)
基于 4px 基准网格：
`0 (0px)`, `0-5 (2px)`, `1 (4px)`, `1-5 (6px)`, `2 (8px)`, `2-5 (10px)`, `3 (12px)`, `4 (16px)`, `5 (20px)`, `6 (24px)`, `8 (32px)`, `10 (40px)`, `12 (48px)`, `16 (64px)`

### 3.3 圆角 (`--ho-radius-*`)
- `--ho-radius-xs: 4px`（微小标签、键盘快捷键）
- `--ho-radius-sm: 8px`（按钮、输入框、列表行）
- `--ho-radius-md: 12px`（卡片、下拉菜单、气泡）
- `--ho-radius-lg: 16px`（主工作区卡片、弹窗主体）
- `--ho-radius-xl: 20px`（悬浮输入框、大容器）
- `--ho-radius-panel: 28px`（独立面板、引导页大卡）
- `--ho-radius-full: 9999px`（胶囊、头像、状态点）

### 3.4 排版体系 (`--ho-font-*`, `--ho-text-*`, `--ho-leading-*`, `--ho-weight-*`)
- **字体族**：
  - `--ho-font-sans`：系统无衬线 + 中文优先回退栈（`PingFang SC`, `Hiragino Sans GB`, `Microsoft YaHei`）
  - `--ho-font-display`：`'Montserrat', var(--ho-font-sans)`
  - `--ho-font-mono`：`'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, ...`（刻意不写裸 `monospace` 防止 Windows 回退宋体）
- **字号阶梯**：`xs (11px)`, `sm (12px)`, `base (14px)`, `md (15px)`, `lg (18px)`, `xl (22px)`, `2xl (28px)`
- **行高**：`tight (1.25)`, `snug (1.375)`, `normal (1.5)`, `relaxed (1.65)`
- **字重**：`regular (400)`, `medium (500)`, `semibold (600)`, `bold (700)`

### 3.5 动效与层级 (`--ho-duration-*`, `--ho-ease-*`, `--ho-z-*`)
- 时长：`--ho-duration-fast (100ms)`, `--ho-duration-base (200ms)`, `--ho-duration-slow (300ms)`
- 曲线：`--ho-ease-standard (cubic-bezier(0.4, 0, 0.2, 1))`, `--ho-ease-celestial (cubic-bezier(0.22, 0.7, 0.3, 1))`
- 层级：`--ho-z-base (0)`, `--ho-z-sticky (10)`, `--ho-z-dropdown (100)`, `--ho-z-overlay (200)`, `--ho-z-modal (300)`, `--ho-z-toast (400)`, `--ho-z-tooltip (500)`

---

## 4. Layer 2 — Semantic Tokens (`tokens/semantic.css`)

按用途分组，在 `body`（Starlight Day）与 `body[data-ho-theme='dark'], body[data-ds-dark-theme]`（Starlight Night）中成对声明：

| 分组 | 核心 Token | 用途 |
| :--- | :--- | :--- |
| **背景 Surface** | `--ho-bg-canvas`, `--ho-bg-surface`, `--ho-bg-elevated`, `--ho-bg-subtle`, `--ho-bg-muted`, `--ho-bg-glass`, `--ho-bg-overlay` | 页面画布、主卡片、浮层、次级区、玻璃态面板、遮罩 |
| **文字 Text** | `--ho-text-primary`, `--ho-text-secondary`, `--ho-text-tertiary`, `--ho-text-muted`, `--ho-text-on-accent`, `--ho-text-link` | 主/次/辅助/弱化文字、强调底反白字、链接 |
| **强调 Accent** | `--ho-accent-primary`, `--ho-accent-hover`, `--ho-accent-active`, `--ho-accent-subtle`, `--ho-accent-border` | 主操作、悬浮/激活态、浅底高亮、选中边框 |
| **边框 Border** | `--ho-border-subtle`, `--ho-border-default`, `--ho-border-strong`, `--ho-border-focus` | 分割线、默认描边、强调描边、焦点环 |
| **交互 Interactive** | `--ho-interactive-hover`, `--ho-interactive-active`, `--ho-interactive-danger-hover` | 列表行、按钮、菜单项的统一交互底色 |
| **状态 Status** | `--ho-status-success`, `--ho-status-success-bg`, `--ho-status-warn`, `--ho-status-warn-bg`, `--ho-status-error`, `--ho-status-error-bg`, `--ho-status-info`, `--ho-status-info-bg` | 成功、警告、错误、信息状态与柔和底色 |
| **阴影与材质** | `--ho-shadow-sm`, `--ho-shadow-md`, `--ho-shadow-lg`, `--ho-shadow-focus`, `--ho-orbit-gradient`, `--ho-star-mist-bg`, `--ho-orbit-canvas-bg` | 统一阴影层次与星穹背景氛围 |

---

## 5. 明暗主题基础设施契约

- **DOM 属性**：
  - `body[data-ho-theme="light" | "dark"]`：Hoshiori 原生主题模式属性，由 `boot-theme.ts`（首屏防闪烁）与 `ThemePresenter`（运行期响应）同步写入。
  - `body[data-ds-dark-theme]`：迁移期兼容属性，与 `data-ho-theme="dark"` 保持同步，待所有旧包迁出 `--dsw-*` 后移除。
- **首屏预绘制底色**：`boot-theme.ts` 直接使用 Hoshiori 星昼 (`#f8f7fd`) 与星夜 (`#131124`) 底色，消除打开瞬间闪烁 DSH 白/黑背景的问题。

---

## 6. 原生基础组件规范（P1 起逐步落地）

所有 P1 原生组件必须满足：
1. **原生消费 `--ho-*` 语义 Token**，不再新增对 `--dsw-*` 的依赖。
2. **完整的状态矩阵**：default / hover / active / focus-visible / disabled / loading（如适用）。
3. **无障碍基线**：键盘导航、`focus-visible` 焦点环、合理的 ARIA 语义。
4. **独立且可组合**：避免为了逃避修改旧组件而包一层「皮肤 Wrapper」。

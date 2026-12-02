# Hoshiori UI Architecture Decision Records (ADRs)

> 记录 Hoshiori 原生 UI 与应用层重构过程中的关键架构决策、背景与取舍，避免跨会话重复讨论或摇摆。

---

## ADR-001：以原生三层 Token 体系替代 `hoshiori-celestial.css` 补丁层

- **日期**：2026-12-02
- **状态**：已采纳（Round 1 实施）
- **背景**：
  此前为了快速呈现视觉方向，直接在 `design-platform.css` 中重绘了 `--dsw-static-deepseek-*` 的 RGB 色值，并外挂了 `hoshiori-celestial.css` 补丁文件。这导致新组件无法消费规范化的 Hoshiori 语义 Token（缺少间距、字号、边框、状态、层级体系），也使产品在源码层面仍强耦合于 DSH 命名。
- **决策**：
  1. 在 `packages/client/ui-theme/src/styles/tokens/` 建立原生 `primitives.css`（Layer 1）与 `semantic.css`（Layer 2），统一使用 `--ho-*` 命名空间。
  2. 移除独立的 `hoshiori-celestial.css` 补丁文件，将其合理的星穹材质与氛围变量收编进 `tokens/semantic.css` 的正式语义分组。
  3. 迁移期内保留 `design-platform.css` 与 `base.css` 作为向下桥接层，将其核心颜色、圆角、字体与动效引用到 `--ho-*` Token，避免一次性打断 50+ 未重构的旧客户端包。
  4. 扩展 `color-tokens.client.spec.ts`，禁止业务样式直接引用 `--ho-color-*` 原语，确保语义边界长期不被破坏。
- **后果**：
  - 正面：所有后续 P1–P4 重构立刻拥有完整、规范、受测试守护的原生设计体系；消除双份色值维护。
  - 短期代价：迁移期桥接文件 `design-platform.css` 仍存在，待 P1–P3 迁完后可整体删除。

---

## ADR-002：引入原生 `data-ho-theme` 主题属性并双写兼容

- **日期**：2026-12-02
- **状态**：已采纳（Round 1 实施）
- **背景**：
  当前明暗主题由 `boot-theme.ts` 与 `ui-layout/ThemePresenter` 通过 `body[data-ds-dark-theme]` 布尔属性驱动，且首屏预绘制底色仍为 DSH 的 `#fff` / `#151517`。
- **决策**：
  1. 在 `boot-theme.ts` 与 `ThemePresenter` 中正式写入 `body[data-ho-theme="light" | "dark"]`。
  2. 迁移期内同时维持 `body[data-ds-dark-theme]`，保证现有依赖该属性的选择器与测试零回归。
  3. 将首屏预绘制背景色更新为 Hoshiori 星昼 (`#f8f7fd`) 与星夜 (`#131124`)。
- **后果**：
  - 新样式一律面向 `body[data-ho-theme="dark"]` 编写，不再依赖 `data-ds-*` 标识。

---

## ADR-003：原生替换基础组件而非堆叠样式包装层

- **日期**：2026-12-02
- **状态**：已采纳（P1 执行准则）
- **背景**：
  在 `packages/client/ui-primitives` 之外新建一层「HoshioriButton 包装 DSH Button」会导致 props 透传臃肿、焦点/无障碍行为分裂以及双重 CSS 覆盖。
- **决策**：
  P1 阶段直接在 `packages/client/ui-primitives` 内逐组重构原生组件实现与样式（改用 `--ho-*` 语义 Token、补齐原生 `Card` 等缺失组件），保持清晰的导出契约并逐步清理 DSH 专用遗留符号（如 `FishLogo`、`RunningWhaleTail`）。

---

## ADR-004：将星瑶空间从 `ui-settings-general` 抽离至独立原生应用层（P2 计划）

- **日期**：2026-12-02
- **状态**：已规划（P2 执行）
- **背景**：
  此前快速落地的 `XingyaoSpacePage` 寄居在 `packages/client/ui-settings-general/src/client/xingyao/` 中，在架构上将 Hoshiori 的核心主体空间变成了通用设置插件的子模块。
- **决策**：
  在 P2 应用骨架重构时，将星瑶空间迁出 `ui-settings-general`，提升为 Hoshiori 顶层应用骨架的原生一级工作区，使「即使移除所有扩展插件，它依然是 Hoshiori」。

# Hoshiori UI & Application Layer Refactor Roadmap

> **目标**：从 UI 基础层出发，将 Hoshiori 彻底重构为拥有独立设计语言、原生组件体系、独立应用骨架与可扩展认知空间的独立软件。**复用 DSH 底层工程底座，但不继承其产品形态。**

---

## 0. 现状审查（Baseline Audit — 2026-12-02）

在正式进入结构性重构前，对仓库此前 UI 改动进行全面盘点，区分**表层美化/补丁**与**可复用的结构性资产**：

### 0.1 已识别的表层美化与架构债务（需逐步替换/清除）
1. **Token 体系仍是 DSH 换色壳**：
   - `packages/client/ui-theme/src/styles/design-platform.css` 虽然将色值替换为星织紫蓝，但所有变量名仍是 `--dsw-static-deepseek-*`、`--dsw-alias-*`、`--dsw-specific-*`。
   - `packages/client/ui-theme/src/styles/hoshiori-celestial.css` 作为外挂补丁文件叠加在 `design-platform.css` 之上，混杂了少量 `--ho-p-*` 与大量散落的页面级视觉变量，缺少系统的间距/排版/层级/语义层。
   - `boot-theme.ts` 首屏仍绘制 DSH 的 `#fff` / `#151517`，且只写入 `data-ds-dark-theme`，没有 Hoshiori 原生 `data-ho-theme` 契约。
2. **品牌与图标命名残留**：
   - `FishLogo.tsx`、`RunningWhaleTail.tsx` 仍保留 DeepSeek 鲸鱼/鱼形命名，只是替换了内部 SVG 路径。
3. **基础组件未原生化**：
   - `packages/client/ui-primitives` 下的 `Button`、`Input`、`Modal`、`Menu`、`Tooltip`、`SegmentedTabs`、`Switch`、`Toast` 等仍为 DSH 原生实现并直接耦合 `--dsw-*`。
4. **星瑶主视图寄居在通用设置插件中**：
   - 此前实现的 `XingyaoSpacePage` 放在 `packages/client/ui-settings-general/src/client/xingyao/` 下，作为设置壳的附属注册项存在，而不是独立的应用级工作区。
5. **应用骨架仍完全沿用 DSH 三栏聊天壳**：
   - `packages/client/ui-layout/src/client/AppFrame.tsx` 与 `ui-sidebar` 仍是 DSH 原有的「左会话栏 + 中对话 + 右辅助栏」信息架构。

### 0.2 保留并复用的底层工程资产
- Cordis 服务与插件运行时、`packages/core/agent-loop`、模型供应商适配、工具执行、MCP、会话持久化、权限管理、子 Agent 调度。
- `packages/experimental/xingyao-core`、`packages/experimental/xingyao-memory`（含 Obsidian 桥接）、`packages/experimental/hoshiori-onebot`。
- `packages/util/home-paths`（独立 `~/.hoshiori` 数据根）与 `scripts/dev-web.ts`（轻量按需构建）。
- `packages/client/ui-theme/tests/` 中的静态 CSS 契约守护测试框架。

---

## 1. 分阶段重构路线图（P0 → P4）

### P0 — 基础设计体系（已完成 ✅）
- [x] **P0.1 原生 Token 架构与主题基础设施**（Round 1）：
  - 在 `packages/client/ui-theme/src/styles/tokens/` 建立原生 `primitives.css` 与 `semantic.css`。
  - 废除补丁式 `hoshiori-celestial.css`，将氛围与材质并入原生语义层。
  - `base.css` 桥接至 `--ho-*` 原语，`boot-theme.ts` 与 `ThemePresenter` 同步输出原生 `data-ho-theme="light" | "dark"` 与星昼/星夜首屏底色。
  - 扩展静态测试守卫，禁止业务样式直接消费 `--ho-color-*` 原语，新增 `hoshiori-tokens.client.spec.ts`。
- [x] **P0.2 图标与品牌原语去 DSH 化**（Round 2）：
  - 在 `ui-primitives` 建立原生 `HoshioriEmblem`（`HOSHIORI_EMBLEM_PATH` / `HOSHIORI_EMBLEM_VIEWBOX`），在 `ui-chat` 建立原生 `OrbitPulse`。
  - `FishLogo.tsx` 与 `RunningWhaleTail.tsx` 降级为兼容再导出；`SidebarRoot`、`EmptyHero`、`XingyaoSpacePage`、`RunningStatus` 全部切换至原生符号。
- [x] **P0.3 全局焦点、滚动条与阴影语义令牌补齐**（Round 2）：
  - 在 `tokens/semantic.css` 补齐明暗对称的 `--ho-focus-ring-*`、`--ho-scrollbar-*`、`--ho-elevation-*` 语义令牌。

### P1 — 原生基础组件体系（核心批已完成 🔄）
- [x] **P1.1 核心原生基础组件与 Card 原语**（Round 2）：
  - 新增原生 `Card` 容器原语（`surface / glass / subtle / hero` 四种材质 + 4px 间距阶梯 + `card.client.spec.tsx` 单测）。
  - 直接重构 `Button.module.css`、`Input.module.css`、`SegmentedTabs.module.css` 消费原生 `--ho-*` 语义 Token 与星轨动效曲线。
- [ ] **P1.2 剩余浮层与表单原语持续原生化**：`Select`、`Switch`、`Checkbox`、`Dialog / Modal`、`Tooltip`、`Dropdown / Menu`、`Toast`。

### P2 — 应用程序骨架与信息架构重构（基础设施与解耦已完成 🔄）
- [x] **P2.1 抽离星瑶工作区注册模块**：将 `XingyaoSpacePage` 从 `ui-settings-general/src/client/index.ts` 解耦至独立模块 `register-hoshiori-workspace.ts`（`HOSHIORI_WORKSPACE_PANEL_ID = 'xingyao'`），与通用设置壳分离。
- [ ] **P2.2 独立包化与顶层导航轨升级**：后续可将 `xingyao/` 独立拆包为 `packages/client/ui-hoshiori-workspace`，并按需演化全局导航轨。

### P3 — 核心页面重构（品牌与核心交互入口已对齐 🔄）
- [x] **P3.1 品牌与核心入口原生对齐**：`BrandWordmark` 切换 `--ho-font-display`，`EmptyHero`、`SidebarRoot`、`XingyaoSpacePage` 切换 `HoshioriEmblem`，`RunningStatus` 切换 `OrbitPulse`。
- [ ] **P3.2 聊天流、工具调用卡片与设置页深度结构重设计**。

### P4 — 面向未来认知架构的扩展性准备（槽位契约已就绪 ✅）
- [x] **P4.1 在 `ui-layout` 声明原生认知架构扩展槽位**：新增 `'hoshiori.status.cognitive'` 与 `'hoshiori.workspace.module'` 两个顶层列表槽位，为未来人格、情绪、注意力、记忆与多渠道模块提供零侵入接入点，不提前固化未成熟认知理论。

---

## 2. 长期验收红线

1. 不通过大型插件或 CSS Patch 伪装成独立产品。
2. 每次重构单元必须通过 TypeScript 编译、相关 Vitest 单测与 `verify-application-entrypoints.ts` 校验。
3. 底层执行能力（Agent Loop / MCP / Session / Permissions / Subagent / OneBot）全程保持可用，零无依据破坏。

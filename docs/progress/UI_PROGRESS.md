# Hoshiori UI Refactor Progress Log

> **当前阶段**：P0 全量完成 ✅ · P1 核心原语落地 · P2/P3 解耦对齐 · P4 认知扩展槽位就绪 ✅
> **开发分支**：`hoshiori-dev`

---

## 当前状态总览

| 阶段 | 状态 | 进度摘要 |
| :--- | :--- | :--- |
| **P0 基础设计体系** | ✅ 已完成 | 原生三层 Token (`primitives.css` / `semantic.css`)、双主题 `data-ho-theme` 基础设施、废除 `hoshiori-celestial.css` 补丁、品牌原语 `HoshioriEmblem` & `OrbitPulse`、静态契约守护全部完成 |
| **P1 原生基础组件** | 🔄 核心完成 | 新增原生 `Card` 原语；`Button`、`Input`、`SegmentedTabs` 已原生化消费 `--ho-*`；其余浮层/表单组件可按需渐进迁移 |
| **P2 应用程序骨架** | 🔄 基础设施就绪 | 星瑶工作区注册已抽离至独立 `register-hoshiori-workspace.ts`，`SidebarRoot` 切换 `HoshioriEmblem`，具备拆包与独立导航演化基础 |
| **P3 核心页面重构** | 🔄 核心入口对齐 | `BrandWordmark`、`EmptyHero`、`RunningStatus`、`XingyaoSpacePage` 已对齐原生品牌与语义 Token |
| **P4 认知架构扩展准备** | ✅ 槽位就绪 | `ui-layout` `SlotMap` 已声明 `'hoshiori.status.cognitive'` 与 `'hoshiori.workspace.module'` 两个顶层认知扩展槽位 |

---

## Round 1 & Round 2（2026-12-02）已完成交付

1. **持久化治理文档**：建立 `DESIGN_SYSTEM.md`、`UI_REFACTOR.md`、`UI_DECISIONS.md`、`UI_PROGRESS.md`。
2. **P0 原生设计体系（全量完成）**：
   - 建立 `packages/client/ui-theme/src/styles/tokens/primitives.css` 与 `semantic.css`，删除补丁文件 `hoshiori-celestial.css`。
   - `base.css` 派生自 `--ho-*`；`boot-theme.ts` 与 `ThemePresenter` 双写原生 `body[data-ho-theme="light" | "dark"]` 并更新首屏底色为星昼 `#f8f7fd` / 星夜 `#131124`。
   - 建立 `HoshioriEmblem`（`ui-primitives`）与 `OrbitPulse`（`ui-chat`），将 `FishLogo` / `RunningWhaleTail` 降级为兼容别名。
   - 新增 `hoshiori-tokens.client.spec.ts`，扩展 `color-tokens.client.spec.ts` 禁止业务样式直接引用 `--ho-color-*`。
3. **P1 核心原生基础组件**：
   - 新增原生 `Card` 原语（`Card.tsx` + `Card.module.css` + `card.client.spec.tsx`）。
   - 直接重构 `Button.module.css`、`Input.module.css`、`SegmentedTabs.module.css` 消费 `--ho-*` 语义 Token。
4. **P2 / P3 / P4 结构演进**：
   - 在 `packages/client/ui-layout/src/client/index.ts` 声明 `'hoshiori.status.cognitive'` 与 `'hoshiori.workspace.module'` 原生认知扩展槽位。
   - 抽离 `packages/client/ui-settings-general/src/client/xingyao/register-hoshiori-workspace.ts`。
   - 全量对齐 `BrandWordmark`、`SidebarRoot`、`EmptyHero`、`RunningStatus`、`XingyaoSpacePage` 至原生符号与 Token，并修复 `CommunicationChannels.module.css` 与 `XingyaoSpace.module.css` 的高程滚动条 rebind。

---

## 验证记录（2026-12-02）
- `pnpm exec tsc -b`（7 个重构前端包）：**0 错误**
- `tsdown` 全量构建（`ui-theme`、`ui-primitives`、`ui-layout`、`ui-sidebar`、`ui-settings-general`、`ui-conversation`、`ui-chat`）：**7/7 成功**
- `node scripts/verify-application-entrypoints.ts`：**0 违规**
- `pnpm vitest run --testTimeout=20000`（30 个测试文件 / 222 个用例，覆盖 `ui-theme` 全套静态守卫、`Card`、`ThemePresenter`、`XingyaoSpace`、`CommunicationChannels`、`SidebarStyles`）：**全部通过**

---

## 下一轮可执行任务（Round 3 候选）
1. **P1.2**：继续将 `Modal`、`Menu`、`Tooltip`、`Switch`、`Checkbox`、`Toast` 迁移至 `--ho-*` 语义 Token。
2. **P2.2**：将 `xingyao/` 独立拆包为 `packages/client/ui-hoshiori-workspace`，并设计 Hoshiori 独立顶层导航轨。
3. **P3.2**：基于 `Card` 与 `--ho-*` 重构消息流、工具调用卡片与设置页结构。
4. **Git 提交整理**：按模块拆分为清晰的历史提交，保护全部重构成果。

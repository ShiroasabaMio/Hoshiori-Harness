# Hoshiori Windows 桌面交接

更新于 2026-12-03。开发目录为 `E:\Projects\Hoshiori`，分支为 `hoshiori-dev`，当前基线是 `45189dc438`（`v0.2.0`）。最新布局在未提交工作树中，与已有的 Core、OneBot、通信和开发脚本改动共存。接手时先看 `git status --short`，按任务范围保留和暂存改动。项目总约定见 [AGENTS.md](AGENTS.md)。

## 当前实操版本

| 入口 | 对应内容 |
| --- | --- |
| 已打开的 Hoshiori 开发窗口 | 从当前工作树构建的全宽布局。交接时已确认主窗口和 Core 启动，窗口留给用户实操。 |
| `Hoshiori_0.2.1-visual.3_x64-setup.exe` | 上一轮双模式预览，包含会话恢复修复。全宽布局需要新的打包。 |
| `Hoshiori_0.2.0_x64-setup.exe` | 已标记的桌面发布基线，原安装包校验值已确认一致。 |

两个安装包都位于 `apps/hoshiori-desktop/src-tauri/target/release/bundle/nsis/`。本机 `visual.3` 为未签名预览，体积 94.20 MiB，SHA-256 为 `590BB0BC1F3A8EFFFAB2DA1493F7BD7C4B1726B060E39859F4EE0564962FBA85`。

## 最新布局与验收

用户把**布局构成**确定为当前视觉验收重点。此前常驻侧栏、全局顶栏和分区标签同时占据首屏，两种模式呈现出办公工作台的骨架。当前星瑶空间使用完整窗口宽度，详情页显示分区导航，离开星瑶空间时恢复之前的侧栏宽度。窗口顶行保留回到大厅和切换模式的入口。

- **陪伴大厅**用小幅平面半身、星瑶名字和冷白蓝紫斜切色块构成主体。对话入口与次级入口错开排布。已有会话时显示真实会话标题和继续入口。
- **工作台**以真实的下一项计划任务为主，显示标题和运行时间。会话、通信和认知模块靠右，Core 读数落在底部。任务目录沿用原有权限与数据。
- **验证结果**。三项受影响的前端包完成类型检查和构建，198 项针对性测试通过。使用隔离 Core 和后台 Edge 验证了常规窗、640 px 窄窗、深色陪伴模式、侧栏恢复、草稿保留、任务写入及入口导航。当前开发窗口供用户继续做原生实操。
- **本机截图**。[陪伴大厅](.artifacts/hoshiori-layout-living.png) · [工作台](.artifacts/hoshiori-layout-operations.png) · [640 px 窄窗](.artifacts/hoshiori-layout-living-narrow.png) · [去立绘灰度构图](.artifacts/hoshiori-layout-living-composition.png)。这些文件位于本机 `.artifacts/`，随仓库交接时需另行携带。

| 代码入口 | 职责 |
| --- | --- |
| [AppFrame](packages/client/ui-layout/src/client/AppFrame.tsx) | 星瑶空间的侧栏和右栏宽度，切回其他面板时恢复用户的侧栏设置。 |
| [首屏组件](packages/client/ui-settings-general/src/client/xingyao/SpaceHome.tsx)与[布局样式](packages/client/ui-settings-general/src/client/xingyao/XingyaoSpace.module.css) | 两种模式的构图、操作顺序和窄窗布局。 |
| [顶部导航](packages/client/ui-settings-general/src/client/xingyao/DesktopWorkspaceBar.tsx)与[星瑶空间](packages/client/ui-settings-general/src/client/xingyao/XingyaoSpacePage.tsx) | 跨页模式、详情导航和真实数据入口。 |
| [任务主区](packages/client/ui-schedule/src/client/OperationsSchedule.tsx)与[会话导航](packages/client/ui-workspace/src/client/navigation.ts) | 下一项计划任务，以及切页期间继续完成的冷启动会话恢复。 |

完整的配色、构图约束及参考作品见 [Windows 视觉系统](apps/hoshiori-desktop/VISUAL_SYSTEM.md)。

## 发布基线（v0.2.0）

Hoshiori 面向用户的唯一入口是 Windows 桌面客户端。按产品决策排除 Electron，采用 **Tauri 2 + WebView2 + 独立单文件 Node SEA Core**。Tauri 负责窗口、托盘、更新检查和进程监督，WebView2 复用现有界面；独立单文件 `hoshiori-core.exe`（由 `@yao-pkg/pkg --sea --compress Zstd` 打包）保留全部 DSH/Cordis 插件与数据，并为后续原生客户端留出独立进程接口。客户端沿用内部 `web` profile 与 `DSH_HOME`（默认 `~/.hoshiori`），升级或覆盖安装时保留原有会话和 OneBot 绑定。入口变更见 [升级指南](docs/upgrade-guide/v0.2.3-alpha.3/hoshiori-desktop-entry/guide.zh.md)。

- **Windows x64 安装包**：`apps/hoshiori-desktop/src-tauri/target/release/bundle/nsis/Hoshiori_0.2.0_x64-setup.exe`
- **体积**：**94.11 MiB**（98,680,298 字节，较 `v0.1.1` 的 417.43 MiB 瘦身 **77.5%**），未签名，内置 Node 24.22.3 SEA
- **SHA-256**：`F6F8F7505CDF5C29367E6F2D007DB6FA3174924F4F457A39EB2A9D5C2242D66C`
- **应用负载**：`hoshiori.exe`、`runtime/hoshiori-core.exe`、`runtime/hoshiori-core-rg.exe`。Core 将运行期依赖封装进单个可执行文件。
- **安装体验**：简体中文 NSIS 向导、`currentUser` 免提权覆盖升级、`zlib` 压缩、`downloadBootstrapper` WebView2 策略
- **旧版清理**：`0.1.0` / `0.1.1` / `0.1.2` 安装包及 `.artifacts/` 旧 `hoshiori-release-*` 目录均已清理

### 近期迭代摘要

- **v0.2.0（单文件 SEA Core，安装秒级化 + 体积破百兆）**
  - `scripts/desktop.ts`：接入仓库内置 `@yao-pkg/pkg --sea --compress Zstd` 与 `deduplicateStagedWorkspacePackages`，将 Core 与全部运行时依赖压缩进单一 `hoshiori-core.exe`（Zstd 压缩比 30.0%），外加 `hoshiori-core-rg.exe`（总计 2 个运行时文件，154.3 MiB），并复用 `.artifacts/hoshiori-pkg-cache` 加速后续构建。
  - `main.rs`、`core_process.rs`：Release 模式自动识别并直接启动 `runtime/hoshiori-core.exe`（同时向后兼容 `node.exe core.mjs` 与源码 `dev:desktop` 模式）。
  - `tests/core.test.mjs`：支持 `HOSHIORI_CORE_EXE` 直接测试单文件 SEA Core，实测 3 项集成测试全部通过且冷启动由 ~5.8s 提速至 **2.6~3.7s**。
- **v0.1.2（瘦身、提速与更新入口）**
  - `tauri.conf.json`：`webviewInstallMode` 改为 `downloadBootstrapper`，NSIS 压缩改为 `zlib`，启用 `SimpChinese` 界面与 `currentUser` 覆盖升级。
  - `scripts/desktop.ts`：新增 `prunePayload` 在随包 Core 测试前裁剪非运行期碎文件与非 win32-x64 prebuilds，实测裁剪 23,955 个文件（182.7 MiB），剩余 20,711 个文件（441.0 MiB），端到端打包耗时从 ~20 分钟降至 4 分 43 秒（283.2s）。
  - `src-tauri/src/updater.rs` + `main.rs`：托盘新增「检查更新」，通过系统 `curl.exe` 查询 `ShiroasabaMio/Hoshiori-Harness` GitHub Releases；有新版时弹 Windows 通知并打开 Release 页面（URL 严格校验仓库 Releases 前缀）。
- **v0.1.1（可靠性与视觉体验）**
  - `main.rs`：托盘新增「重启 Hoshiori Core」，支持运行中平滑重启及 Core 异常退出后一键恢复。
  - `webview.rs`：封装 `AuthState`，单处理器动态切换 origin 与 `Cookie`，重连新 Core 时清理旧 filter 与 `/api/remote.mux` Cookie。
  - `core_process.rs`：每次启动前将非空 `core.log` 轮转为 `core.prev.log`，日志文件以 `append` 模式打开避免 `stdout`/`stderr` 并发写覆盖。
  - `shell/index.html`、`shell/failure.html`：零 JS CSP 下升级亮/暗主题自适应启动页与故障恢复页。
  - `scripts/desktop.ts`：`try ... finally` 自动清理 `%TEMP%\hoshiori-release-*` 临时目录，并自动探测本机 `NSIS_PATH`。

## 接手时先读

| 入口 | 职责 |
| --- | --- |
| [原生窗口和托盘](apps/hoshiori-desktop/src-tauri/src/main.rs) | 启动页、单实例、隐藏/恢复、托盘菜单（含重启 Core / 检查更新 / 打开日志 / 退出）、故障恢复 |
| [进程监督](apps/hoshiori-desktop/src-tauri/src/core_process.rs) | 启动 Core、Windows Job Object 回收、就绪/退出协议、日志轮转（`core.log` → `core.prev.log`） |
| [更新检查](apps/hoshiori-desktop/src-tauri/src/updater.rs) | 通过系统 `curl.exe` 查询 GitHub Releases、语义化版本比较、受限前缀打开下载页 |
| [WebView2 鉴权](apps/hoshiori-desktop/src-tauri/src/webview.rs)与 [服务端鉴权](packages/host/authentication-desktop/src/index.ts) | `AuthState` 动态按 Core origin 注入 HTTP 凭据，实时连接使用随机环回地址 + `/api/remote.mux` HttpOnly SameSite Strict Cookie |
| [Core 入口](apps/hoshiori-desktop/core.mjs)与 [profile 配置](apps/hoshiori-desktop/desktop.patch.yml) | 调用 DSH `web` profile runner，关闭浏览器自动启动 |
| [打包脚本](apps/hoshiori-desktop/scripts/desktop.ts)、[运行时闭包检查](scripts/verify-runtime-closure.ts)与 [Core 测试](apps/hoshiori-desktop/tests/core.test.mjs) | 校验依赖闭包、deploy + 裁剪非运行期文件、仓库外用随包 Node 测试 Core、生成 NSIS 安装包并清理临时目录 |

安全边界：当前按同一 Windows 用户的本地信任模型运行。启动凭据走继承管道，Core 仅监听随机环回地址，WebView 无 Tauri capabilities，内嵌壳页保持零 JS CSP。参见 [进程权限说明](apps/hoshiori-desktop/README.zh.md)。

## 本机环境与常用命令

本机 Rust 工具链与 NSIS 均位于仓库 `.artifacts/` 目录（未写入全局系统 PATH），执行 Cargo 或打包前请先配置环境变量：

```powershell
$env:CARGO_HOME  = 'E:\Projects\Hoshiori\.artifacts\hoshiori-toolchain\cargo'
$env:RUSTUP_HOME = 'E:\Projects\Hoshiori\.artifacts\hoshiori-toolchain\rustup'
$env:NSIS_PATH   = 'E:\Projects\Hoshiori\.artifacts\hoshiori-nsis-tool-9fcdb8eccd324d55b7d2a3ef145d50e6\nsis-3.13'
$env:Path        = "$env:CARGO_HOME\bin;$env:NSIS_PATH;$env:Path"
```

常用命令（在 `E:\Projects\Hoshiori` 根目录执行）：

```powershell
# Rust 单元测试（离线锁定）
cargo test --locked --manifest-path apps/hoshiori-desktop/src-tauri/Cargo.toml

# Core 集成测试
pnpm --filter @deepseek-ai/hoshiori-desktop test

# 复用已构建 Core/UI 产物快速启动调试版 / 打包安装包
pnpm run start:desktop
pnpm --filter @deepseek-ai/hoshiori-desktop run bundle

# 全量重建产物并打包 / 类型检查
pnpm run package:desktop
pnpm run build:check --serial
```

## 验收记录

- **2026-12-03（v0.2.0）**：
  - `cargo test --locked`：**3/3 通过**。
  - 仓库外单文件 SEA Core 测试（`HOSHIORI_CORE_EXE=hoshiori-core.exe`）：**3/3 通过**，总耗时 6.6s（冷启动 2.6~3.7s）。
  - NSIS 产出 `Hoshiori_0.2.0_x64-setup.exe`（94.11 MiB，仅 3 个落盘文件），源码与标签 `v0.2.0` 已推送至 `origin/hoshiori-dev`。
- **2026-12-03（v0.1.2）**：
  - `cargo test --locked`：**3/3 通过**（`credential_is_scoped_to_the_owned_port_and_transport`、`rotate_log_preserves_previous_non_empty_session`、`semver_comparison_handles_prefixes_and_prereleases`）。
  - 随包 Node Core 测试（裁剪后 payload，仓库外执行）：**3/3 通过**（匿名拒绝、授权连接、跨源 WS 拒绝、显式关闭/EOF 退出、非法监听地址拒绝）。
  - `pre-commit` 钩子（针对桌面端变更）：`oxlint` 0 error / 0 warning、`whitespace`、`vendor manifest guard` 全部通过。
  - NSIS 产出 `Hoshiori_0.1.2_x64-setup.exe`（170.51 MiB，打包总耗时 283.2s），源码与标签 `v0.1.2` 已推送至 `origin/hoshiori-dev`。
- **2026-12-02（基线）**：
  - `build:artifacts --serial` 8 项通过，`build:check --serial` Host/Client 通过。
  - 隔离 `DSH_HOME` 安装启动、关窗保活 Core、单实例唤醒、宿主强杀由 Job Object 回收 Core、WebView2 `/api/remote.mux` 101 升级均已通过。

## 接手顺序与待验收

1. **先收集当前开发窗口的实操反馈。** 从大厅进入会话，切工作模式，查看下一项任务，再返回大厅。重点看全宽构图、第一眼的焦点、窄窗操作和入口是否容易找到。用户在实操期间保留窗口，自动验证使用隔离数据在后台执行。
2. **按实操结果收敛布局后打包。** 从当前工作树构建一个新编号预览包，校验解包的 Core 与界面。覆盖安装、托盘恢复/通知/重启/退出、故障恢复和现有用户数据保留分别记录实际结果。历史安装包用于对照。
3. **真实联调与发行。** 模型调用、QQ／OneBot、代码签名与正式发布仍待实测或完成。Android 保留接口规划，本阶段交接面向 Windows。

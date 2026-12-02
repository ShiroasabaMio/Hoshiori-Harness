# Hoshiori Windows 桌面交接

更新于 2026-12-03。开发目录为 Windows 上的 `E:\Projects\Hoshiori`，远端为 `origin`（`https://github.com/ShiroasabaMio/Hoshiori-Harness.git`），分支为 `hoshiori-dev`，已打标签 `v0.2.0`（前序标签 `v0.1.1`、`v0.1.2`）。接手时先看 `git status --short`（注：工作树中部分 `.ts`/`.tsx` 若仅显示 CRLF/LF 换行符差异，提交时请按任务文件精准 `git add`）。项目总约定见 [AGENTS.md](AGENTS.md)。

## 当前交付（v0.2.0）

Hoshiori 面向用户的唯一入口是 Windows 桌面客户端。按产品决策排除 Electron，采用 **Tauri 2 + WebView2 + 独立单文件 Node SEA Core**。Tauri 负责窗口、托盘、更新检查和进程监督，WebView2 复用现有界面；独立单文件 `hoshiori-core.exe`（由 `@yao-pkg/pkg --sea --compress Zstd` 打包）保留全部 DSH/Cordis 插件与数据，并为后续原生客户端留出独立进程接口。客户端沿用内部 `web` profile 与 `DSH_HOME`（默认 `~/.hoshiori`），升级或覆盖安装时保留原有会话和 OneBot 绑定。入口变更见 [升级指南](docs/upgrade-guide/v0.2.3-alpha.3/hoshiori-desktop-entry/guide.zh.md)。

- **Windows x64 安装包**：`apps/hoshiori-desktop/src-tauri/target/release/bundle/nsis/Hoshiori_0.2.0_x64-setup.exe`
- **体积**：**94.11 MiB**（98,680,298 字节，较 `v0.1.1` 的 417.43 MiB 瘦身 **77.5%**），未签名，内置 Node 24.22.3 SEA
- **SHA-256**：`F6F8F7505CDF5C29367E6F2D007DB6FA3174924F4F457A39EB2A9D5C2242D66C`
- **随包文件数**：安装落盘仅 **3 个文件**（`hoshiori.exe` + `runtime/hoshiori-core.exe` + `runtime/hoshiori-core-rg.exe`），彻底消除 2 万+ `node_modules` 碎文件写入与 Defender 逐个扫描瓶颈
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

## 下一步与遗留项

1. **v0.2.0 实机交互验收（优先）**：
   - 安装或覆盖升级 `Hoshiori_0.2.0_x64-setup.exe`，确认简体中文向导、秒级安装体验及 `~/.hoshiori` 数据保留。
   - 托盘验收：关窗后从托盘恢复（确认同 Core PID）、点击「发送测试通知」、点击「检查更新」、点击「重启 Hoshiori Core」（确认切回启动页并拉起新 Core PID 且原 `core.log` 轮转为 `core.prev.log`）、点击「退出 Hoshiori」（确认宿主与 Core 均退出）。
   - 故障恢复验收：单独结束 Core 进程，确认故障页出现、托盘可打开日志目录且点击「重启 Hoshiori Core」可直接恢复。
2. **GitHub Release 发布（可选）**：如需让托盘「检查更新」命中真实版本，在 `ShiroasabaMio/Hoshiori-Harness` 上为标签 `v0.1.2` 创建 GitHub Release 并上传 `Hoshiori_0.1.2_x64-setup.exe`。
3. **联调与代码清理**：
   - 真实模型与 QQ / OneBot 联调。
   - 清理仓库历史未提交改动遗留的 15~18 条 `oxlint` 风格告警（位于 `packages/experimental/hoshiori-onebot/`、`packages/client/ui-settings-general/`、`packages/experimental/xingyao-memory/`、`scripts/dev-web.ts`），以及处理 Windows 下的 CRLF/LF 行尾一致性。
   - 代码签名、完整 `tauri-plugin-updater` 静默自动更新、Android 客户端保持后续规划状态。

# Hoshiori Windows 桌面交接

更新于 2026-12-03。开发目录为 Windows 上的 `E:\Projects\Hoshiori`，分支为 `hoshiori-dev`。桌面实现和其他开发改动已纳入版本控制。接手时先看 `git status --short`，按文件划分任务并保留已有修改。项目约定见 [AGENTS.md](AGENTS.md)。

## 当前交付

Hoshiori 面向用户的唯一入口是 Windows 桌面客户端。按产品决策排除 Electron，采用 Tauri 2 + WebView2 + 独立 Node Core。Tauri 负责窗口、托盘和进程管理，WebView2 复用现有界面。独立 Node Core 保留 DSH/Cordis 插件与数据，并为后续原生客户端留出独立的进程接口。Windows 客户端使用与现有原型相同的内部 `web` profile 和 `DSH_HOME`，默认目录为 `~/.hoshiori`。继续使用同一个数据目录即可访问原有会话和 OneBot 绑定。上游 DSH 的平台发布命令及内部 Web 调试命令仍在仓库中。入口变更见 [升级指南](docs/upgrade-guide/v0.2.3-alpha.3/hoshiori-desktop-entry/guide.zh.md)。

Windows x64 安装包为 `apps/hoshiori-desktop/src-tauri/target/release/bundle/nsis/Hoshiori_0.1.2_x64-setup.exe`，大小 170.51 MiB（178,793,376 字节），未签名，内置 Node 24.22.3。SHA-256 为 `B960D60A1E18B457DA1A694E9E5217A1B29DF9DBEBCFFE7BF5DC6B325766B963`。旧版 `0.1.0`/`0.1.1` 安装包已清理。要从开始菜单使用这次的构建，运行安装包一次（已安装旧版可直接覆盖升级，保留 `~/.hoshiori` 数据）。源码调试版可通过仓库命令启动。

### v0.1.2 更新与极速瘦身优化

- **安装包瘦身与安装提速**：`webviewInstallMode` 改为 `downloadBootstrapper`、NSIS 压缩改为 `zlib`，并在 `scripts/desktop.ts` 中新增 `prunePayload` 裁剪 23,955 个非运行期碎文件（182.7 MiB）；安装包从 417.43 MiB 降至 170.51 MiB（-59.2%），总打包时间降至 4 分 43 秒。
- **托盘「检查更新」**：新增 `src-tauri/src/updater.rs`，通过系统 `curl.exe` 查询 `ShiroasabaMio/Hoshiori-Harness` 的 GitHub Releases，发现新版本时弹 Windows 通知并打开 Release 下载页。
- **NSIS 中文覆盖升级**：配置 `SimpChinese` 简体中文安装界面与 `currentUser` 模式，覆盖安装平滑替换旧版。

### v0.1.1 桌面端优化

- 托盘新增「重启 Hoshiori Core」入口，支持运行中平滑重启及 Core 异常退出后一键恢复。
- WebView2 鉴权改为单处理器动态切换（`AuthState`），重连新 Core 时清理旧环回地址 filter 与 `/api/remote.mux` Cookie。
- Core 启动前将非空 `core.log` 轮转为 `core.prev.log`，日志以 `append` 模式打开避免 `stdout`/`stderr` 并发写覆盖。
- 升级零 JS CSP 下的启动页与故障页界面，提供亮/暗主题自适应与清晰恢复指引。
- 打包脚本 `scripts/desktop.ts` 增加 `finally` 清理临时发布目录与本机 `NSIS_PATH` 自动探测。

## 接手时先读

| 入口 | 职责 |
| --- | --- |
| [原生窗口和托盘](apps/hoshiori-desktop/src-tauri/src/main.rs) | 启动页、单实例、隐藏和恢复窗口、托盘菜单、通知、故障页 |
| [进程监督](apps/hoshiori-desktop/src-tauri/src/core_process.rs) | 启动 Core、建立 Windows Job Object、交换就绪与退出消息、超时回收 |
| [Core 入口](apps/hoshiori-desktop/core.mjs)和 [profile 配置](apps/hoshiori-desktop/desktop.patch.yml) | 调用 DSH profile runner，沿用现有业务与数据，关闭浏览器自动启动 |
| [WebView2 鉴权](apps/hoshiori-desktop/src-tauri/src/webview.rs)和 [服务端鉴权](packages/host/authentication-desktop/src/index.ts) | HTTP 按 Core origin 注入凭据。实时连接使用仅限随机环回地址和 mux 路径的 HttpOnly、SameSite Strict Cookie |
| [打包脚本](apps/hoshiori-desktop/scripts/desktop.ts)、[运行时依赖检查](scripts/verify-runtime-closure.ts)和 [Core 测试](apps/hoshiori-desktop/tests/core.test.mjs) | 检查工作区依赖闭包，在仓库外用随包 Node 验证 Core，然后生成 Windows 安装包 |

目前按同一 Windows 用户的本地信任模型运行。启动凭据走继承管道，Core 只监听环回地址，WebView 无 Tauri capabilities。WebSocket Cookie 不按端口隔离，长期方案优先评估原生实时通道。Android 阶段预留版本化 Core API，另行设计设备配对、分设备权限、加密传输和撤销。参见 [进程权限说明](apps/hoshiori-desktop/README.zh.md)。

## 构建与运行

在 Windows x64 上准备 VS C++ Build Tools、Windows SDK、Rust MSVC 和 WebView2，使用根清单指定的 Node 与 pnpm 版本。已生成 Core 和界面产物时可直接使用 `start:desktop`。构建安装包时使用根命令 `package:desktop`，它指向 Hoshiori。上游 `package:desktop:win:x64` 属于 DSH 原有发布流程。完整步骤见 [构建指南](apps/hoshiori-desktop/README.zh.md#build-and-debug)。

```powershell
pnpm install --frozen-lockfile
pnpm run start:desktop
pnpm run dev:desktop
pnpm run package:desktop
```

本机首次自动准备 NSIS 时出现 Windows 错误 17。使用校验过的 NSIS 3.13，将 `NSIS_PATH` 指向包含 `makensis.exe` 的目录，复用已编译的发布版完成了打包。仓库类型检查建议用 `pnpm run build:check --serial`。上次采样中 PowerShell 峰值 170 MiB，Host 类型检查的 `node.exe` 峰值 5.8 GiB，进程树峰值 6.2 GiB。此前报告的占用没有同期采样。

## 验收记录

以下为 2026-12-02 的实测结果。构建日志在本机 `.artifacts/`，安装测试使用隔离的 `DSH_HOME`。

| 范围 | 结果 |
| --- | --- |
| 构建与类型检查 | `build:artifacts --serial` 8 项通过，`build:check --serial` 的 Host 和 Client 均通过 |
| 随包 Core | 仓库外 3 项通过，覆盖匿名拒绝、授权连接、跨源 WebSocket 拒绝、显式关闭、父进程断开及非法监听地址 |
| Rust | `cargo test --locked --manifest-path apps/hoshiori-desktop/src-tauri/Cargo.toml` 通过 1 项凭据范围测试 |
| Windows 安装与启动 | 在隔离目录安装成功，在 PATH 只含 Windows 系统目录时运行随包 Core。关闭主窗口后 Core PID 保持，第二次启动恢复原窗口，强制结束宿主后 Core 被回收 |
| WebView2 | 调试实例加载了现有 UI 和默认工作区，`/api/remote.mux` 返回 WebSocket 升级状态 101 |

## 下一步

优先完成 Windows 发布版的托盘和故障处理验收。使用隔离的 `DSH_HOME` 启动安装版，记录应用与 Core PID。关闭主窗口后从托盘重新打开，确认同一 Core 继续运行。点击「发送测试通知」，记录 Windows 实际弹窗结果，若系统通知设置影响结果则一并记录。然后从托盘选择「退出 Hoshiori」，验证宿主和 Core 进程退出。重新启动，单独结束测试 Core 进程，确认故障页出现且能从托盘打开日志目录。验收时把托盘显式退出与已通过的宿主强制结束分别记录。

签名、自动更新、真实模型和 QQ 联调仍待验证。保留当前安装包作为本地验收件，后续发布流程单独处理签名与更新。Android 保持规划状态。

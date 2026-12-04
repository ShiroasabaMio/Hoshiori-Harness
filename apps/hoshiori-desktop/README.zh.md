# Hoshiori Windows 客户端

[English](README.md) | 中文

Windows 窗口从全宽的星瑶大厅启动。大厅和工作台提供会话与调度入口，窗口顶行始终可以返回大厅、切换模式。工作模式使用同一份任务目录、会话与主体数据，保留设置中保存的外观偏好。布局、用色及素材参见 [Windows 视觉系统](VISUAL_SYSTEM.md)。

Tauri 2 管理 WebView2 窗口、单实例、托盘、桌面通知和 Core 生命周期。Core 在独立 Node 进程中启动现有 DSH/Cordis profile，桌面窗口沿用现有 Hoshiori 界面。内部 profile 仍名为 `web`，客户端沿用 `DSH_HOME`（默认为 `~/.hoshiori`）和现有 profile、会话及 OneBot 绑定。关闭主窗口后 Core 继续运行。从托盘选择 **退出 Hoshiori** 停止 Core。

<a id="build-and-debug"></a>

## 构建与调试

使用 Windows x64，安装 Visual Studio C++ Build Tools、Windows SDK、Rust MSVC 工具链、WebView2，以及根清单指定版本的 Node 和 pnpm。在仓库根目录执行以下命令。

```powershell
pnpm install --frozen-lockfile
pnpm run dev:desktop
# Reuse built Core and UI artifacts to start the debug app
pnpm run start:desktop
# Build the unsigned NSIS installer
pnpm run package:desktop
# Package existing Core and UI artifacts
pnpm --filter @deepseek-ai/hoshiori-desktop run bundle
```

调试版启用 WebView2 开发者工具。可从托盘打开 Core 日志目录或发送 Windows 测试通知。安装程序位于 `src-tauri/target/release/bundle/nsis`，内置固定版本的 Node。打包脚本先在源码目录之外使用随包 Node 测试 Core，再生成安装程序。运行 `pnpm --filter @deepseek-ai/hoshiori-desktop test` 可用隔离数据目录测试已构建的 Core。根目录的 `start:web` 和 `dev:web` 用于内部界面开发。上游应用仍使用原有的平台专用 DSH 打包命令。

Tauri 可使用已安装的 Windows NSIS 编译器。若自动准备 NSIS 时出现 Windows 错误 17，将 `NSIS_PATH` 设为包含 `makensis.exe` 的目录，再重新打包。

## 进程权限

原生宿主在 Windows Job Object 中启动 Core，通过私有继承管道传递启动凭据。Core 监听随机环回地址和临时端口。宿主检查就绪状态并仅向该源注入 HTTP 凭据。WebSocket 使用随机地址和 mux 路径下的 HttpOnly、SameSite Strict Cookie，服务器检查同源。Cookie 不区分端口。本地信任模型以当前 Windows 用户为界，WebView 不获授 Tauri capabilities。主窗口只能导航到内嵌启动页、故障页或当前 Core 源。显式退出会先尝试限时关闭，再由 Job Object 回收剩余子进程。

Android 可以针对版本化的部分 Core API 实现独立客户端。启用远程监听前需要设计配对、设备凭据、分设备权限、传输加密及权限撤销。本阶段 Windows 客户端走私有环回连接。

---
kind: upgrade-guide
description: "Hoshiori 的根目录桌面命令现在启动并打包 Windows Tauri 客户端。"
---

# Hoshiori 桌面命令

[English](guide.md) | 中文

## 变更

根目录的 `dev:desktop`、`start:desktop`、`build:desktop` 和 `package:desktop` 脚本之前面向上游 DSH 桌面应用，现在面向 Hoshiori Windows 客户端。

## 迁移

1. 安装 [Hoshiori 构建指南](../../../../apps/hoshiori-desktop/README.zh.md#build-and-debug)列出的 Windows 工具。
2. 运行 `pnpm run dev:desktop`，确认出现 Hoshiori 窗口和托盘图标。保留已有的 `DSH_HOME` 设置即可继续使用原有数据。
3. 运行 `pnpm run package:desktop` 生成 NSIS 安装包。

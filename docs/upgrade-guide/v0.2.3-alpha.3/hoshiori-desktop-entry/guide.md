---
kind: upgrade-guide
description: "Hoshiori's root desktop commands now launch and package the Windows Tauri client."
---

# Hoshiori desktop commands

English | [中文](guide.zh.md)

## Change

The root `dev:desktop`, `start:desktop`, `build:desktop`, and `package:desktop` scripts previously targeted the upstream DSH desktop. They now target Hoshiori for Windows.

## Migration

1. Set up the Windows tools listed in the [Hoshiori build guide](../../../../apps/hoshiori-desktop/README.md#build-and-debug).
2. Run `pnpm run dev:desktop` and confirm that the Hoshiori window and tray icon appear. Keep your existing `DSH_HOME` setting to reuse the same data.
3. Run `pnpm run package:desktop` to build the NSIS installer.

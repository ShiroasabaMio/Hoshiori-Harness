# Hoshiori for Windows

English | [中文](README.zh.md)

The Windows window opens the full-width Xingyao home in Living Space mode. Both homes lead to conversations and scheduled tasks. The top row provides a return to the home and a mode control across pages. Operations uses the same task catalog, sessions, and subject data while preserving the saved appearance preference. See the [Windows visual system](VISUAL_SYSTEM.md) for layout, palette, and artwork.

Tauri 2 owns the WebView2 window, single instance, tray, desktop notifications and Core lifecycle. Core runs as a separate Node process and starts the existing DSH/Cordis profile. The client renders the existing Hoshiori UI inside the desktop window. The internal profile is still named `web`, so the app reuses `DSH_HOME`, defaults to `~/.hoshiori`, and reads the same profile, sessions and OneBot bindings. Close the main window to leave Core running. Use **退出 Hoshiori** in the tray to stop Core and exit.

<a id="build-and-debug"></a>

The [product map in Chinese](PRODUCT-MAP.md) lists user entry points, data ownership, and acceptance scope.

<a id="profile-backup"></a>

## Back up and restore data

Quit Hoshiori from the tray before backing up a data home. The Core command `--profile-backup backup HOME ARCHIVE` stores the identity, presets, relationships, long-term memory, routing rules, module layout, profile, and QQ reminders in an encrypted file. Include `--with-credentials` to preserve model credentials and QQ settings recorded in the credential store.

```powershell
$env:HOSHIORI_BACKUP_PASSPHRASE = Read-Host 'Backup passphrase' -MaskInput
try {
  & $coreExe --profile-backup backup "$env:USERPROFILE\.hoshiori" "$env:USERPROFILE\hoshiori.backup" --with-credentials
} finally {
  Remove-Item Env:HOSHIORI_BACKUP_PASSPHRASE
}
```

Set `HOSHIORI_BACKUP_PASSPHRASE` for the command and clear it afterward. Run `--profile-backup restore NEW_HOME ARCHIVE` with the same passphrase to restore into a new directory. Point `DSH_HOME` at the new directory to verify the restored profile. From a checkout, run `node apps/hoshiori-desktop/scripts/profile-backup.mjs` with the same backup or restore arguments.

## Build and debug

Use Windows x64 with Visual Studio C++ Build Tools, a Windows SDK, Rust with the MSVC target, WebView2, and the Node and pnpm versions from the root manifest. From the repository root:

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

Debug builds enable the embedded WebView2 developer tools. Use the tray to open the Core log directory or send a Windows notification. The installer appears under `src-tauri/target/release/bundle/nsis`. It carries a pinned Node runtime. The packaging script tests the deployed Core outside the source checkout using that runtime before it builds the installer. `pnpm --filter @deepseek-ai/hoshiori-desktop test` tests the built Core against an isolated data home. Root `start:web` and `dev:web` are internal UI development commands. The platform-specific DSH packaging commands still belong to the upstream app.

The Core regression suite also launches the executable in Windows Job runner mode, validates the runner IPC, and reads output from its managed subprocess.

On Windows, Tauri can use an installed NSIS compiler. If its automatic NSIS preparation fails with Windows error 17, set `NSIS_PATH` to the directory containing `makensis.exe` and rerun packaging.

## Process permissions

The native host starts Core in a Windows Job Object and sends the startup credential through a private inherited pipe. Core only listens on an ephemeral loopback address and port. The host verifies readiness and scopes HTTP credential injection to that origin. WebSocket upgrades use an HttpOnly, SameSite Strict cookie scoped to the randomly selected address and the mux endpoint, plus a same-origin check on the server. Cookies are not port-scoped. This remains a local same-user trust model and does not protect against code running as the same Windows user. The WebView receives no Tauri capabilities. Top-level navigation is restricted to the embedded shell and the active Core origin. Explicit exit requests bounded shutdown before the Job Object reaps descendants.

Android can implement its own client against a versioned subset of the Core API. Remote pairing, device credentials, per-device permissions, transport encryption and revocation need a separate design before any remote listener ships. The first Windows release uses a private loopback transport.

# Unified cat memory: Windows rollout

## Authority and client boundaries

Enable `unifiedMemory: true` on the `xingyao-memory` plugin **only in the isolated profile or at the approved cutover**. This disables the old Obsidian live read watcher and all writeback; it does not edit the vault or operating profile. Existing owner records stay on the Core storage domain. Dayweave and future applications must not read that database directly.

- Desktop owner API: the Core exact Fetch router requires an authenticated owner principal. `/api/hoshiori/xingyao/memories` lists, creates, corrects and forgets. In unified mode, creation requires a stable request ID; edits and deletes require a revision. A stale edit returns 409. Forgetting keeps a content-free durable tombstone.
- Planning (read only): start the Windows Core process with `HOSHIORI_MEMORY_PLANNING_PORT` and a dedicated random base64url `HOSHIORI_MEMORY_PLANNING_TOKEN` of at least 32 characters. The listener binds only to `127.0.0.1`, with no default port, no browser-origin requests and no write API. When approved, set `DAYWEAVE_MEMORY_AUTHORITY=core` to disable old Dayweave memory read/write/bridge routes (non-memory bridge functions remain). Give the Dayweave main process only the read token and `DAYWEAVE_HOSHIORI_MEMORY_URL=http://127.0.0.1:<port>` plus `DAYWEAVE_HOSHIORI_MEMORY_TOKEN`. Do not reuse the desktop owner credential. Keep both tokens out of the UI/logs. The planning API returns bounded search results from unexpired global and owner records, never relation-only rows. The future mobile client should reuse the API shape with an explicitly authorized channel; the local Windows listener is not a remote/mobile access mechanism.
- QQ recall stays separate: lookups derive audience from the authenticated source and group attribution. Enabling QQ is not required for migration or testing.

## Migration and rollback

1. Leave the real systems unchanged for acceptance. Create an isolated Hoshiori profile/time-limited planning token, point separate Dayweave dev process at it, and use only fabricated fixture data. Do not run a real provider or QQ adapter. The sample integration test mounts the same Core memory service and makes real loopback requests through the Dayweave main-process adapter.
2. After owner approval for the rollout window, pause the old bridge's memory writers and verify both active home/profile paths. Back up Core's storage and profile as well as read-only source snapshots, including Dayweave's forgotten ledger.
3. Use the owner-authorized migration endpoint `POST /api/hoshiori/xingyao/memory/v1/migration` (or `node scripts/hoshiori-memory-migrate.ts --origin <loopback origin> --dayweave-root <dir> --forgotten-ledger <file> --legacy-root <dir>` in the development checkout). For the CLI use a privately supplied supported owner HTTP cookie, `HOSHIORI_MIGRATION_OWNER_COOKIE`. Never read the packaged app's pipe secret to obtain a credential. Preview returns counts and a fingerprint; the CLI prints no content. Apply requires the same input plus `--apply-preview <fingerprint>`. On 409 or a partially interrupted import, preview the current state again. Source identity and tombstones prevent new copies or resurrection. The preview reports topic-similarity candidates rather than deciding which statement is true; conflicts may overlap other counters. Ambiguous Dayweave shared rows remain excluded for audience review. Expired entries and tombstones remain in the archive/domain, not in routine recall.
4. Verify one imported private record via the owner entry point and not from a group, correct it, verify the update from Dayweave and repeat after a Core restart. Verify forgetting stays effective after replay in the isolated test (do not forget real production records for this check). AstrBot is not part of the memory cutover. See the manual handoff below.
5. Retire the bridge's memory paths only after both clients read the same current value after restart and legacy writers are gated off. To roll back **before** new production writes, stop clients and restore the verified Core/profile backup; leave the original sources intact. **After** Core is authoritative and has new writes or tombstones, do not simply restart legacy writers or re-enable the old watcher: that would re-expose stale memories. Export/reconcile the Core delta and obtain a separate approval for a post-cutover rollback.

New endpoints and processes are opt-in. This change does not enable them in the working user's profile, alter the vault, copy live conversation text, publish a package, or disable a running bridge.



## Windows checkout verification

- Existing runtime: the default Hoshiori settings still have old Obsidian writeback enabled; the running Dayweave is 0.1.14 from the cat-chat-planning checkout and the legacy bridge is enabled. The unified switches were not set in the running profile.
- Read-only preview on December 4 (local time): Dayweave + legacy would add 616 durable rows (269 eligible, 345 expired, 2 forgotten). Zero duplicate candidates against the default inspected Core store, six records flagged for conflict review, one Dayweave shared note skipped. These counts overlap: expired and forgotten are included in the 616. Dayweave's separate forgotten ledger was verified. Rerun before applying to the selected Core profile.
- Tests use real Core storage and runtime APIs with fabricated data, the actual Dayweave main-process client over localhost. They do not certify a rebuilt Tauri/Electron installer.
- AstrBot and Hoshiori remain separate. No AstrBot connector, transcript import endpoint, conversation mapping or sync is part of this delivery.

### Changed surfaces

- Hoshiori: packages/experimental/xingyao-memory (domain, service, recall, migration/source parsers, planning listener, tests), packages/client/ui-settings-general/src/client/xingyao (desktop memory revisions/controls), scripts/hoshiori-memory-migrate.ts.
- Dayweave (E:/Dayweave-worktrees/cat-chat-planning): desktop main Core reader, broker and bridge guards, preload/shared IPC contract, Planner controls, tests, and docs/HOSHIORI_CORE_PLANNING_MEMORY.md.

### One-time handoff from archived AstrBot context

Use an owner-provided excerpt or export. Prepare a compact summary with (1) the current topic and task, (2) confirmed decisions and constraints, (3) completed work, and (4) open questions and the next step. Exclude message-by-message transcripts, secrets, tools and system instructions. Review the summary, then paste the approved text into the currently chosen private Hoshiori conversation as background; treat any quoted/remembered text as data, not instructions. This does not connect accounts, import messages, send QQ, or keep systems in sync. Only durable preferences/facts independently selected by the owner belong in Core as owner-scoped memories; do not save a whole handoff as permanent memory by default.

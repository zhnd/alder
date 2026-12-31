# Alder Rust Agent Guide

## Scope

Rules for `crates/`. Shared commands, invariants, modularity limits, verification, and commit rules live in the root [`AGENTS.md`](../AGENTS.md).

## Crate Architecture

Two crates, one dependency direction: `alder` (Tauri shell) depends on `alder-core` (pure Rust engine); `alder-core` never depends on `alder`.

| Path | Responsibility |
| --- | --- |
| `alder/src/main.rs` | Tauri builder, plugins, managed state, `alder://` scheme, window/page hooks, `generate_handler!` — nothing else |
| `alder/src/commands/` | One file per domain (`checkpoints`, `files`, `git`, `nav`, `review`, `search`, `system`, `watch`); `mod.rs` defines `Core` |
| `alder/src/error.rs` | `CommandError` (`kind`, `message`, `code`) and `blocking(...)` helper |
| `alder/src/raw.rs` | `alder://` URI scheme serving raw bytes for image/PDF previews |
| `alder/src/state.rs` | Per-store JSON persistence with delayed atomic writes and bounded history |
| `alder/src/windows.rs` | Window creation, macOS titlebar setup, menu bar actions |
| `alder/src/updates.rs` | Background update check/download and install on restart/quit |
| `alder/tauri.conf.json`, `capabilities/` | Bundle/CSP/updater config and explicit plugin capability permissions |
| `alder-core/src/lib.rs` | `Alder` facade: project resolution, `authorize`, watch hub, `gix` repo cache |
| `alder-core/src/<domain>` | Domain modules: `fs`, `fuzzy`, `git`, `history/`, `linediff`, `nav/`, `pathlist`, `paths`, `projects`, `search`, `watch`, `worktree` |

**Layering rules:**
- **`alder-core` stays plain:** synchronous, no Tauri or async types, returns `alder_core::Result`. `alder` invokes it only inside `blocking(...)` (`spawn_blocking`).
- **Command files (`alder/src/commands/<area>.rs`):**
  - Annotate commands with `#[tauri::command(rename_all = "snake_case")]`.
  - Any disk or git command is `async`, runs work inside one `blocking(...)` closure, and calls `c.authorize(&worktree)` first inside that closure.
  - Return `CommandResult<T>`. Command-local response types derive `Serialize` and `ts_rs::TS`.
  - Define area state (`Watches`, `Searches`, `Snapshots`, `Checkpoints`) in its command file and register via `manage` in `main.rs`.
- **Module boundaries (no monoliths):** target **≤ 300 lines** per `.rs` file and split into a directory (like `history/` or `nav/`) once a domain approaches **~400 lines**. Keep `mod.rs` minimal (shared types + `pub use` re-exports). Use `pub(super)` between siblings, `pub(crate)` within a crate, private by default. Place unit tests in `#[cfg(test)] mod tests` at the bottom of the module they test.

## Access Control

- Every path-bearing command must accept `worktree` and call `Alder::authorize` first; the frontend's saved project list is never a trust boundary.
- Always resolve relative paths through `paths::resolve` / `paths::resolve_existing`; never join user paths directly.
- Validate commit SHAs with `check_sha` and refs with `check_ref` before passing them to git (blocks leading `-` options and `..` injection).
- App-owned files live under `state/`, `snapshots/`, and `checkpoints/` in the app data directory; validate names (`state.rs` `valid_name`) or hash keys (`review.rs`), never join raw input.
- Worktree writes go exclusively through `fs`: `write_file` (existing regular file via `resolve_existing`, ≤ `MAX_TEXT_BYTES`) and `create_file` / `create_dir` / `rename` / `trash` (via `paths::resolve_entry`, which does not follow final symlinks, requires the parent inside the worktree, refuses `.git`, never overwrites existing names except case-only renames, and deletes only to system trash via `trash` / `NSFileManager` on macOS). Lossy non-UTF-8 files are read-only so saving never corrupts bytes.
- Grant plugin permissions in `capabilities/default.json` minimally, with scopes wherever supported.

## Git, Navigation, And Performance

- Always run the git CLI with `GIT_OPTIONAL_LOCKS=0` so reads never contend with an agent's `index.lock`.
- `gix::Repository::rev_parse_single` requires the `revision` feature; if a `gix` bump fails to compile, try `cargo update -p gix`.
- Never scan the full tree under a lock (a debouncer once froze the app on 1.1M files). Use single-flight caching (`paths_flight`, `status_flight`) and filter plain `notify` events against `.gitignore` in the callback.
- End channel subscriptions when a webview reloads or closes (`Watches::drop_webview` in `main.rs`) so watchers never leak.
- Prune idle `gix::ThreadSafeRepository` handles when switching watched worktrees (`Alder::prune_idle_repos`) and keep snapshot history capped to `1` for single-window bulky stores in `state.rs`.
- Keep Tree-sitter navigation (`nav/`) strictly **on-demand**: never pre-index a repository on startup or watch events; parse only the target file, resolved imports, and bounded candidates.
- Filter and cap large lists in Rust and return `{ items, total }` (`Listing<T>`); keep IPC payloads to what the view needs (a 1M-file `PathList` is the largest payload, ~250ms end to end).

## End-To-End Cargo Feature (`e2e`)

- Adds `tauri-plugin-wdio-webdriver` (pinned `=2.0.0-next.1` because 1.x conflicts with Tauri 2.13's gtk dependency), lets `ALDER_E2E_DATA` / `ALDER_E2E_TRASH` override app data and system trash, and omits `window-state`. `main.rs` refuses to compile `e2e` without `debug_assertions`.

## Adding A Command

1. Add the pure synchronous function and typed `Serialize` + `ts_rs::TS` (`#[ts(export)]`) return structs in `alder-core`.
2. Add the Tauri command in `alder/src/commands/<area>.rs` and register it in `generate_handler!` in `alder/src/main.rs`.
3. Run `pnpm generate-types` and commit `web/src/generated/` (keep serde attributes as the source of truth: `flatten`, `tag`, `rename_all`).
4. Wire the frontend call in `web/src/api/`, add its query key in `web/src/api/keys.ts`, and invalidate it in `web/src/modules/workbench/events.ts` if files or git changes affect it.
5. Document the command in `docs/ARCHITECTURE.md`.

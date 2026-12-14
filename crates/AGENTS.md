# Alder Rust Agent Guide

## Scope

- This file covers the Rust app under `crates/`; shared rules (commands, product invariants, verification, commits) are in the root [`AGENTS.md`](../AGENTS.md).

## Layout And Modules

Two crates, one direction: `alder` (the Tauri app: commands, windows, saved state) depends on `alder-core` (the library: worktrees, files, search, git, watching); `alder-core` never depends on `alder`.

| Path | Holds |
|---|---|
| `alder/src/main.rs` | the Tauri builder: plugins, managed state, the `alder` scheme, page-load and window hooks, every command in `generate_handler!`; nothing else |
| `alder/src/commands/` | one file per area (`files`, `review`, `search`, `git`, `watch`, `system`); `mod.rs` holds the `Core` state type every area uses |
| `alder/src/error.rs` | `CommandError` (how a `alder_core::Error` reaches the page: `kind`, `message`, `code`) and `blocking` |
| `alder/src/raw.rs` | the `alder://` scheme: a file's bytes for `<img>` and the PDF viewer |
| `alder/src/state.rs` | the saved state: one JSON file per page store, delayed atomic writes |
| `alder/src/windows.rs` | opening windows, the menu bar and its actions |
| `alder/src/updates.rs` | updates: background check and download, install on restart or quit, the menu's check |
| `alder/tauri.conf.json`, `capabilities/` | the app's configuration (bundle, CSP, updater endpoint and key) and what windows may call besides the app's commands |
| `alder-core/src/lib.rs` | the `Alder` facade the commands call: resolving projects, `authorize`, watches and their caches |
| `alder-core/src/<domain>.rs` or `<domain>/` | one module per domain (`fs`, `git`, `pathlist`, `paths`, `search`, `watch`, `worktree`, `history/`, ...) |

**`alder-core` stays plain:** synchronous, no Tauri / async types, results as `alder_core::Result`. `alder` calls it only inside `blocking(...)` (`spawn_blocking`).

**A command area file** (`commands/<area>.rs`):
- every command is `#[tauri::command(rename_all = "snake_case")]`, so the page passes arguments under their Rust names, like the generated types it reads;
- every command that touches the disk or runs git is `async` and does that work in one `blocking(...)` closure; a command with a worktree path authorizes first (`c.authorize(&worktree)`) inside it;
- it returns `CommandResult<T>`; a response type that is not a core type is defined in the area file and derives `Serialize` and `ts_rs::TS` like the core ones;
- state the area keeps (`Watches`, `Searches`, `Snapshots`) is defined there and registered with `manage` in `main.rs`.

**A domain that grows becomes a directory**, like `history/`: `mod.rs` keeps the types and helpers its files share and re-exports them (`pub use log::*;` ...), so callers keep writing `history::log(...)`. A helper one sibling file needs from another is `pub(super)`; crate-internal is `pub(crate)`; everything else is private by default. Tests sit at the bottom of the file whose code they test (`#[cfg(test)] mod tests`).

**Where code goes:** git, files and parsing in `alder-core` (a function returning a typed, `Serialize` + `TS` struct); arguments, authorization and the command's shape in `alder/src/commands`; windows, menus and app lifecycle in `main.rs` / `windows.rs`.

## Access Control

- A command with a path must take `worktree` and pass `Alder::authorize` first (it must be an existing git worktree). The app keeps no list of allowed paths: the page's saved project list is the user's, not a permission.
- Relative paths always go through `paths::resolve` / `resolve_existing`; never join paths yourself.
- Hashes go through `check_sha` and ref names through `check_ref` before they reach git arguments (so a leading `-` is not read as an option, and `..` not as a range).
- The app writes its own files, in the app data folder (`state/`, `snapshots/`); names that come from the page are checked (`state.rs` `valid_name`) or hashed (`review.rs`), never joined as given.
- In a worktree it writes only through `fs`: `write_file` (the editor's save: an existing regular file, resolved with `resolve_existing`, at most `MAX_TEXT_BYTES`), and `create_file`, `create_dir`, `rename`, `trash` (the file tree). Those four resolve with `paths::resolve_entry`, which does not follow a final symlink (renaming or trashing a link acts on the link), needs the parent folder inside the worktree, and refuses anything in `.git`. They never replace an existing name (a change of case only is allowed) and delete only to the system trash (`trash` crate, through `NSFileManager` on macOS: its default asks Finder through AppleScript, which needs a permission). A file whose bytes are not valid UTF-8 reads as `lossy` and the page does not let it be edited, since saving the replacement characters would corrupt it.
- What a window may call beyond the app's commands is in `capabilities/default.json`; add a plugin permission there only for what the page uses, with a scope where the plugin has one (the opener's URL schemes).

## End-To-End Feature

- The `e2e` feature adds `tauri-plugin-wdio-webdriver` (a WebDriver server on 127.0.0.1, `TAURI_WEBDRIVER_PORT`), lets `ALDER_E2E_DATA` replace the data folder and `ALDER_E2E_TRASH` stand in for the system trash (`fs::trash_into`), and leaves out `window-state` (so a test instance never moves the development window). `main.rs` refuses to compile it without `debug_assertions`. The plugin is pinned (`=2.0.0-next.1`): 1.x requires an older gtk than Tauri 2.13, which Cargo cannot resolve even on macOS.

## Git And Performance

- Run the git CLI with `GIT_OPTIONAL_LOCKS=0`; otherwise `git status` takes the agent's `index.lock`.
- gix's `rev_parse_single` needs the `revision` feature; if a gix upgrade does not build, try `cargo update -p gix` (the local index may be stale).
- Never scan the whole tree while holding a lock: notify's debouncer once scanned 1.1M files under a lock and froze the page. Cache expensive results with single-flight; watch files with the plain watcher and filter by `.gitignore` in the callback.
- A Channel's callbacks die with the page: a subscription must end when its webview loads a new page or closes (`Watches::drop_webview`, called from `main.rs`), or the watch it holds lives on.
- Design list commands for tens of thousands of items: filter and cap in Rust and return the total (`Listing<T>`).
- A large answer is serialized to JSON once and read by the page through Tauri's IPC scheme; keep answers to what the page shows (the path list of a million-file worktree is the largest, about 250ms end to end).

## Adding A Command

- In order: the core function in its domain module; the command in its area file under `alder/src/commands/`, then in `generate_handler!` in `main.rs`; the call on the web side (below).
- Every type a command returns derives `ts_rs::TS` with `#[ts(export)]`; run `pnpm generate-types` and commit `web/src/generated`. Keep serde attributes the source of truth: ts-rs follows `flatten`, `tag` and `rename_all`.
- Update the front end too: the call in its area's file under `web/src/api/` (`call<T>("name", { ... })`) and the query key in `web/src/api/keys.ts`; if the data changes with files or git, invalidate it in `web/src/modules/workbench/events.ts`.
- Add a row to the command table in `docs/ARCHITECTURE.md`.

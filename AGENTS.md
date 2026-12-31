# Alder Agent Guide

## Scope

- Shared rules for the whole repository live here. Rust rules: [`crates/AGENTS.md`](crates/AGENTS.md). Web rules: [`web/AGENTS.md`](web/AGENTS.md). The closest file to what you edit wins; explicit user instructions override all of them.
- Write only `AGENTS.md`; never add `CLAUDE.md` or `CLAUDE.local.md` (any `CLAUDE*.md` disables subdirectory `AGENTS.md` discovery in Claude Code).
- Put only what the code itself cannot tell you here: commands, invariants, pitfalls, and boundaries. Architecture and API reference live in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); user-facing usage lives in [`README.md`](README.md).

## Commands

Run all commands from the repository root (`pnpm` workspace: root + `web`).

| Command | Purpose |
| --- | --- |
| `pnpm install` | Install dependencies and Lefthook git hooks |
| `pnpm dev` | Run `tauri dev --additional-watch-folders crates/alder-core` (Next.js on `127.0.0.1:3300` + Tauri window with Rust/Web hot reload; `Ctrl+C` stops both) |
| `pnpm format` | Auto-format Rust (`cargo fmt`) and Web (`biome check --write`) |
| `pnpm check` | Full static check: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `biome check`, `tsc --noEmit` |
| `pnpm test` | Run all Rust (`cargo test`) and Web (`node --test`) unit tests |
| `pnpm generate-types` | Regenerate `web/src/generated/` from Rust `ts-rs` types (never edit generated files by hand) |
| `pnpm e2e` | Build `target/e2e` with Cargo feature `e2e` and run `e2e/*.test.mts` |
| `pnpm build` | Build signed release bundle + DMG (`TAURI_SIGNING_PRIVATE_KEY`, maintainer path `~/.tauri/alder.key`); use `pnpm build --no-bundle` without signing |
| `pnpm release <patch\|minor\|major\|version>` | Create `release/v<version>` PR branch with bumped `Cargo.toml` / `Cargo.lock` (push only when asked) |

**Command caveats:**
- **Dev port:** configured in `web/.env.development` (`PORT`, sourced before Next starts) and `crates/alder/tauri.conf.json` (`devUrl`). Keep it off `3000`, `3100`, and `4000-4200`.
- **E2E tests:** each test file launches an isolated instance (`ALDER_E2E_DATA`, `ALDER_E2E_TRASH`, WebDriver port `4546`), stops it by PID, and runs silently in background (`ActivationPolicy::Accessory`, hidden window) unless `E2E_SHOW_WINDOW=1` (`E2E_APP_LOG=1` prints app logs). Because WebKit suspends `requestAnimationFrame` in hidden windows, page code waiting on DOM updates must use timers, not `rAF`. Synthetic keys use `execCommand('insertText')` (click into code first; click UI buttons instead of native menu shortcuts like `⌘S`), and native dialogs go through `askUser` (`web/src/lib/dialog.ts`) answered via `app.answer(...)`.
- **Git hooks (`lefthook.yml`):** pre-commit formats staged files and verifies `web/src/generated` matches Rust types; pre-push runs clippy and `tsc`. Run manually via `./node_modules/.bin/lefthook run pre-commit --all-files`. Hooks invoke `./node_modules/.bin/...` directly because `pnpm exec` may run `pnpm install` mid-commit.

## Product Invariants

- **Writes only what the user explicitly requests:** worktree writes are restricted to editor save (`write_file` on an existing file) and file tree `create_file`, `create_dir`, `rename_path`, and `trash_paths` (always system trash, never permanent delete). Never touch `.git`, and never run git commands that mutate repository state (`add`, `commit`, `checkout`, etc.).
- **No HTTP server:** the UI communicates exclusively via Tauri IPC (`invoke`, `Channel`, and the `alder://` custom scheme). Do not open listening ports. The sole exception is the dev-only `e2e` WebDriver server on `127.0.0.1` (refuses to compile in release).
- **App-owned state only:** persistent state lives as JSON in the app data directory (`~/Library/Application Support/io.github.zhnd.alder/`, `dev/` for debug builds), never inside user repositories and never in webview storage (except theme in `localStorage` to prevent first-paint flash). Every command validates its explicit `project` / `worktree` path (`project_missing` / `worktree_missing`).
- **Million-file scale:** assume 1,000,000 files, 100,000 commits, and tens of thousands of branches/tags. Every walk, list, index, and git invocation must stay bounded and fast at that scale.

## Modularity And Performance

- **No monolith files:** keep every source file (`.rs`, `.ts`, `.tsx`) focused on one clear responsibility. Target **≤ 300 lines**; treat **~400 lines** as a trigger to split into focused submodules or a feature directory. Never grow 600–1,000+ line "god files" mixing state, async loaders, algorithms, and UI rendering.
- **Pure logic stays pure and testable:** extract non-trivial algorithms (layout/scroll geometry, diff/tree building, parsing, ranking, filtering) into standalone pure modules with unit tests, separate from Tauri command plumbing or React hooks.
- **Optimize memory and frame time without hurting UX:** avoid leaks across worktree/tab switches, bound caches and virtualizer overscan, and avoid unnecessary WebKit GPU compositing layers.

## Verification

- Before finishing any change, run `pnpm check` and `pnpm test` and read the **entire** output (never grep only for `error`/`warning`, which once hid a `cargo fmt` failure).
- Verify performance-sensitive work against a large repository (~1M files), not only a small demo repo.
- For manual UI checks, use the `pnpm dev` Tauri window (a browser at `:3300` cannot call Tauri IPC). Do not run multiple dev instances. Use `pnpm build` only to verify release bundling (CSP, static export, updater); release builds use the real data folder, not `dev/`.
- Stop only processes you started, by PID, never by process name.

## Docs And Commits

- Update `README.md` and `docs/ARCHITECTURE.md` whenever behavior changes. Write docs in clear English without unnecessary jargon.
- When asked to commit, commit straight to `main`; never push unless explicitly asked.
- Commit messages: imperative summary line, blank line, then concise *why* and key changes.

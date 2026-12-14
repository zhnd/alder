# Alder Agent Guide

## Scope

- This file covers the whole repository: rules shared by both halves. Rust app: [`crates/AGENTS.md`](crates/AGENTS.md). Web front end: [`web/AGENTS.md`](web/AGENTS.md). The file closest to what you edit wins; explicit requests from the user in the conversation override all of them.
- Write only `AGENTS.md`; do not add `CLAUDE.md` or `CLAUDE.local.md`. Claude Code (v2.1.277+, default "Project instructions" setting) reads the root `AGENTS.md` when there is no `CLAUDE.md`, and a subdirectory's `AGENTS.md` when it reads a file there; any `CLAUDE.md` or `CLAUDE.local.md` turns that off.
- Only what the code does not tell you belongs here: commands, constraints, pitfalls, decisions. Design, layout and API are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); usage is in [`README.md`](README.md).

## Commands

- The repository is a pnpm workspace (root and `web`); run commands from the root. Install: `pnpm install`.
- Develop: `pnpm dev` runs the stack in `dekit.yaml` and attaches its console; it keeps running in the background after the console closes. Two tasks: `web`, the Next dev server on http://127.0.0.1:3300 (hot reload), and `app`, `tauri dev`, which opens the app's window on that server and rebuilds and restarts the app when `crates/` change. The UI's port is in `web/.env.development` (`PORT`; the dev script sources it into the shell first, because Next reads `PORT` before its own `.env` loading) and in `crates/alder/tauri.conf.json` (`devUrl`); keep it off 3000, 3100 and 4000-4200, which other local projects use.
- Build: `pnpm build` (`tauri build`: the UI, then the release app and its disk image in `target/release/bundle`). It signs the update it makes, so it needs `TAURI_SIGNING_PRIVATE_KEY` (the key or its path; the maintainer's is `~/.tauri/alder.key`, no password); `pnpm build --no-bundle` builds without it.
- Release: `pnpm release <patch|minor|major|version>` creates a `release/v<version>` branch with the bumped `Cargo.toml` / `Cargo.lock` for a Release PR (or run `.github/workflows/prepare-release.yml` on GitHub). Merging that `release/v*` PR triggers `.github/workflows/release.yml`, which gates on `ci.yml`, tags `v<version>`, generates release notes, builds, and publishes the GitHub release. Push only when the maintainer asks.
- End-to-end: `pnpm e2e` builds the app with the `e2e` feature into `target/e2e` (apart from `tauri dev`'s `target/debug`) and runs `e2e/*.test.mts` with Node's test runner. Each test file starts its own instance on a fresh git repository with its own data folder (`ALDER_E2E_DATA`) and WebDriver port 4546, drives the window with webdriverio (`e2e/app.mts`), and stops that instance by its PID. The debug build loads the UI from the dev server, so the dekit `web` task must be running. Synthetic keys go through `execCommand('insertText')`: they do not exercise the input method or native menus (⌘S; click the page's own buttons instead), and need a DOM selection (click into the code first). Native dialogs go through `askUser` (`web/src/lib/dialog.ts`): a test answers them with `app.answer(...)`. "Delete" moves into the test's own folder (`ALDER_E2E_TRASH`), never the user's trash. `E2E_APP_LOG=1` shows the instance's log. By default `e2e` runs silently in the background on macOS (`ActivationPolicy::Accessory`, hidden window, no focus stealing); set `E2E_SHOW_WINDOW=1` to display the test window for debugging. The test window is usually hidden or covered, and WebKit runs no animation frames there: page code that waits for the DOM must use timers, not `requestAnimationFrame`.
- Check: `pnpm check` (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `biome check`, `tsc --noEmit`); format: `pnpm format` (rustfmt + Biome); test: `pnpm test`.
- API types: the front end's are generated from the Rust types with ts-rs into `web/src/generated` (do not edit them); `pnpm generate-types` regenerates them (it runs the export tests; the output folder and `number` for 64-bit integers are set in `.cargo/config.toml`).
- Git hooks: Lefthook (`lefthook.yml`), installed by `pnpm install`. Before a commit: Biome and rustfmt on the staged files (fixes re-staged), and the API types must match the Rust types; before a push: clippy and the TypeScript check. Run them by hand with `./node_modules/.bin/lefthook run pre-commit --all-files`. Hooks call `./node_modules/.bin/...` directly: `pnpm exec` may run `pnpm install` inside a commit.

## Product Invariants

- **Writes only what the user asks for**: the commands that change a worktree are the editor's save (`write_file`, an existing file) and the file tree's `create_file`, `create_dir`, `rename_path` and `trash_paths` (to the system trash, never deleted outright); none of them touches `.git`. No command runs a git operation that changes a repository (stage, commit, checkout...). Editing code is mainly the agents' job; these are for small changes by hand.
- **No server**: the page calls the Rust app through Tauri's IPC (commands, channels, the `alder://` scheme for file bytes). Do not add an HTTP server or open a port. The one exception is the end-to-end tests' WebDriver server (the `e2e` cargo feature, below): development builds only, on 127.0.0.1, and a release build with the feature does not compile.
- **The app's own files only**: what the app remembers is JSON files in its data folder (`~/Library/Application Support/io.github.zhnd.alder/`, `dev/` inside it for development builds), never in a repository and not in the webview's storage (only the theme is, in localStorage, to draw before the page loads). Every command names its project or worktree path, and the app only checks it (fails with `worktree_missing` / `project_missing` when it is not a git repository or worktree).
- **Huge repositories**: a million files, a hundred thousand commits, tens of thousands of branches and tags. Design and verify every list, walk and git call at that scale.

## Verification

- Before finishing, run `pnpm check` and `pnpm test` and read the whole output; do not grep it for "error" / "warning" (that once hid a `cargo fmt` failure).
- Verify against a large repository (around a million files), not only a small demo repository.
- Try changes on the one dekit stack, kept running for the whole session (`pnpm exec dekit …`): `up` then `wait +autostart` if `ls` does not show it ready. After a change, read `logs app` / `logs web` for build errors and check the app's window; `restart app` if it needs a clean start. A plain browser at :3300 shows the UI but cannot call the app, so check behavior in the window. Do not start more instances. `pnpm build` is only for checking the release bundle (CSP, bundled assets, the updater artifacts); the release app uses the real data folder, not `dev/`.
- Stop only processes you started, by PID, never by name: other projects run Next dev servers on this machine too. `dekit restart app` can leave the previous `target/debug/alder` running with its window; check `pgrep -fl target/debug/alder` after a restart.

## Docs And Commits

- When behavior changes, update `README.md` and `docs/ARCHITECTURE.md`. Docs are in English, written for someone new to the project: say what and why, avoid abbreviations and jargon.
- When the maintainer asks for a commit, commit straight to `main`; do not push unless asked.
- Commit messages: an imperative summary line, a blank line, then why and the main changes.

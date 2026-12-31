<p align="center">
  <img src="web/assets/icons/icon.svg" width="96" height="96" alt="Alder icon">
</p>

<h1 align="center">Alder</h1>

<p align="center">
  <strong>Read what your coding agents changed, across every Git worktree.</strong><br>
  A calm, fast desktop workbench built with Rust &amp; Tauri for reviewing AI-authored code, leaving inline comments, and exploring Git history without ever touching your repository state.
</p>

<p align="center">
  <a href="#installation">macOS (Apple Silicon) &amp; Windows (x64)</a> ·
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#development">Development</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a>
</p>

---

## Why Alder?

Coding agents write code fast across multiple branches and worktrees; reviewing it shouldn't mean juggling ten terminal tabs or polluting your repo with draft PRs.

- **Built for agent iteration** — Track what changed *since you last reviewed it*, anchor inline comments as agents edit files, and export selected comments as one structured prompt.
- **Zero Git interference** — Alder never stages, commits, or checks out branches, never writes inside `.git`, and runs `git` with `GIT_OPTIONAL_LOCKS=0` so it never blocks an agent's `index.lock`.
- **Monorepo scale** — Native `notify` filtering by `.gitignore`, incremental `git status` patching, and Rust-side Myers diffing (`gix::diff::blob`), tested on repositories with 1M+ files.

---

## Features

### Multi-Project & Multi-Worktree Workspace
- **Compact project switcher & worktree tabs** — Switch between saved Git repositories (or plain folders) from a searchable project menu (`⌃⌘P` / `Ctrl+Alt+P`) and attention-sorted worktree switcher (`⌃⌘W` / `Ctrl+Alt+W`), leaving the title bar for the active project's worktree tabs (with right-click copy branch name, reveal in Finder, open in editor, and open in external terminal).
- **Zero-cost inactive tabs** — Only the focused worktree is watched; inactive tabs still surface local unsent comment counts and files waiting for re-review with zero Git calls.
- **On-demand status & missing detection** — Count uncommitted files across every worktree when asked, and gracefully recover if an agent removes a worktree outside Alder.
- **Command-line launch & single-instance forwarding** — Open Alder straight from a terminal at a repository, working-tree changes (`alder changes [path]`), a file and line (`alder open path:42`), blame (`alder blame path:42`), or commit history (`alder log [sha]`); if Alder is already running, the existing window focuses and jumps straight there.
- **Plain folder support** — Non-Git directories work with the full file tree, `.gitignore` filtering, previews, search, and live updates.

### Focused Change Review & Diffs
- **VS Code-style grouping & sorting** — Organizes working-tree changes into **Conflicts**, **Staged** (`HEAD` vs index), and **Changes** (index vs working tree, including untracked files), viewable as a flat list or compacted tree, sortable by path or most recently modified, with folder/group batch review, a Staged / Unstaged / Combined toggle when a file has both, and a right-click context menu.
- **Three diff layouts & rich diff tools** — **Split** (aligned columns), **Fluid** (Kaleidoscope-style two columns with curved connector lines and synchronized scrolling), and **Unified**, configurable in **Settings → 差异** or the viewer's `…` menu, alongside inline word/character diff granularity, copy current hunk (patch / old / new), re-collapse expanded context, an interactive scrollbar overview ruler showing change blocks and comment markers, and side-by-side / swipe / onion-skin **Image Diffs**.
- **Changed since reviewed** — Mark files reviewed (`R`); if an agent edits a reviewed file again, its badge turns amber (**Stale**) and shows only what changed since your review (`V` toggles back to full diff against `HEAD`).
- **Auto-folded noise** — Lock files and generated files (respecting `.gitattributes` `linguist-generated`) start collapsed, and whitespace-only diffs are flagged cleanly.
- **Pause live updates (`⌘⇧L` / `Ctrl+Shift+L`)** — Freeze the UI while an agent is mid-edit; the title bar surfaces the pause control automatically during active edits and counts incoming changes until you resume.

### Inline Comments & Prompt Export
- **Line, file-level, and general comments** — Comment on diff lines, any working-tree source file in Files view, a whole file, or the entire worktree; insert `suggestion` replacement blocks (`⌘G` / `Ctrl+G`) and apply them directly to working-tree files with conflict checking and undo.
- **Sent & verification lifecycle** — Copying comments as a prompt moves them to **Sent (awaiting verification)** instead of discarding them, so you can verify and resolve each item after the agent iterates (either from the header popover or docked in the Changes sidebar's **评论** tab), or re-copy / reopen individual comments.
- **Smart re-anchoring** — Comments track moved lines across agent edits and move to an **Outdated** banner with their quoted snippet if the code was rewritten.
- **Flexible prompt copy** — Export ticked comments in structured Chinese, structured English, or compact `@path#Lstart-Lend` format (configured in **Settings → 差异**) ready to paste into Claude Code, Codex, Cursor, or any CLI agent.

### Code Reading, Previews & Safe Quick Edits
- **Syntax-highlighted viewer, sticky scopes & gutter micro-diff** — Powered by a virtualized Light-DOM viewport renderer backed by `@pierre/highlights` Wasm (`LiveTokenizer` flat token arrays, tokenizing only visible lines on demand) with switchable built-in light and dark syntax themes (Pierre, VS Code Light/Dark Modern, GitHub, One, Catppuccin, Tokyo Night, Vitesse, Dracula, Nord, Solarized, Gruvbox, Rosé Pine, and Everforest, configurable in **Settings → 外观** or the Command Palette), Sticky Lines enclosing function/class headers, lazy-loaded `@pierre/diffs/edit` in-place file and diff editing, clickable Git gutter change bars with an inline micro-diff popup (inspect `HEAD` lines, copy old code, conflict-safe hunk revert with undo, or open full diff) + `F7` hunk navigation, Tree-sitter-powered `⌘+click` go-to-definition / import & barrel chains (clicking a declaration switches to references), `⌥+click` AST-verified references picker (scoped by visibility and grouped by import affinity), `@` in-file symbol outline (`⌘⇧O`), `path:line` & `@path#Lstart-Lend` agent reference copy, remote web links (GitHub, GitLab, CNB with line anchors), and jump history (`⌃-` / `⌃⇧-`).
- **Conflict-safe saving & Hot Exit** — Edits never silently overwrite an agent's changes on disk; optional auto-save stops if the file changed externally, and unsaved drafts persist across restarts and `⌘Q` quit confirmation.
- **Rich previews** — Rendered Markdown (GFM tables, task lists, footnotes, GitHub alerts, KaTeX math, Mermaid diagrams, and a collapsible table of contents), SVG/image previews with zoom controls, and PDFs.
- **File tree ops, tabs & search** — Create, rename (`F2`), trash (`⌘⌫`), optional auto-reveal active file in tree, file/folder history & external terminal from Explorer menus, reopen closed tabs (`⌘⇧T`), quick open (`⌘P` / `⌘⇧O`) with optimal fuzzy file & folder matching (matched folders automatically list their files underneath, trailing `/` or `Tab` browses inside folders, `⌘↵` reveals in Explorer, `@:` groups symbols, `#` searches commits), in-file find (`⌘F`) across code, diffs, and Markdown preview (shared history, selection seeding, Find in Selection `⌥⌘L`, overview ruler ticks, `⌘G`/`F3` stepping), and cancellable ripgrep content search (`⌘⇧F`) with persistent `↑`/`↓` query history, Rust-side path filtering (`*.tsx !test`), changed-files-only scope, context menu actions, and `F4`/`⇧F4` match stepping.

### Read-Only Git History & Analysis
- **Commit graph** — Ported VS Code swimlanes with incremental paged layout, passing-lane folding, `first-parent` merge folding, fork-point fading, Jump to HEAD, optional stash nodes, `←`/`→` parent-child keyboard stepping, `⌘/Shift+Click` two-commit direct comparison, and rich graph search (`@author`, `file:`, `branch:`, `#hash`, `diff:` / `diff~:` pickaxe content search, `after:` / `before:` date ranges with quick presets).
- **Branch & commit compare** — Compare your branch + working tree or any two refs/commits (searchable across 10k+ refs) in either **Merge Base** (three-dot PR view) or **Direct** (two-dot tree diff) mode, with direction swapping, full review checkmarks, and inline commenting.
- **Historical tree, reflog & iterative blame** — Browse the complete repository file tree at any commit lazily on demand (`gix`), inspect read-only `HEAD` reflog history, view file history (`--follow`) and selected-line history (`git log -L`), and step backward through previous revisions directly from the blame gutter or hover card (including revision-view blame and `.git-blame-ignore-revs` support).

---

## Installation

### macOS (Apple Silicon, macOS 12+)

Install via [Homebrew](https://brew.sh) (**recommended**):

```sh
brew tap zhnd/tap
brew trust zhnd/tap
brew install --cask alder
xattr -dr com.apple.quarantine /Applications/Alder.app
```

Or download `Alder_<version>_aarch64.dmg` from the [latest release](https://github.com/zhnd/alder/releases/latest) and drag **Alder** to `/Applications`. Because Alder is not Apple-notarized (and Homebrew 5+ removed `--no-quarantine`), clear the quarantine attribute once before first launch:

```sh
xattr -dr com.apple.quarantine /Applications/Alder.app
```

*(Alternatively, open Alder once, then click **Open Anyway** in **System Settings → Privacy & Security**.)*

### Windows (x64)

Download `Alder_<version>_x64-setup.exe` (NSIS installer) from the [latest release](https://github.com/zhnd/alder/releases/latest).

### Auto-Updates & Local Data

- **Silent signed updates** — Installed builds check GitHub Releases (`latest.json`) in the background, verify signatures against the built-in minisign public key, and apply updates on restart or quit. On macOS, run Alder from `/Applications` (not directly from a DMG or Downloads) so it can replace itself.
- **Local-only state** — Single-instance app with zero telemetry or accounts. State and review snapshots live in plain JSON inside your OS app data directory (`~/Library/Application Support/io.github.zhnd.alder/` on macOS, `%APPDATA%\io.github.zhnd.alder\` on Windows), never inside your repositories.

---

## Keyboard Shortcuts

| Shortcut (macOS / Win) | Action |
|---|---|
| `⌘P` / `Ctrl+P` | Quick open files & folders (`dir/` browse, `Tab` enter folder, `⌘↵` reveal in tree, `file:42`, `@` / `@:` symbols, `>` commands, `#` commits) |
| `⌘⇧O` / `Ctrl+Shift+O` | Go to symbol in current file |
| `⌘⇧P` / `Ctrl+Shift+P` | Command palette |
| `⌘⇧F` / `Ctrl+Shift+F` · `F4` / `⇧F4` | Search across all or changed files · Next / previous search hit |
| `⌘F` · `⌘G` / `F3` · `⌘E` · `⌥⌘C/W/R/L` | Find in file / diff / Markdown preview · Next / prev match · Use selection · Toggle case / word / regex / selection |
| `⌃G` | Go to line |
| `⌘ + Click` · `⌥ + Click` · `⌃-` / `⌃⇧-` | Go to definition / import · Find all references · Jump back / forward |
| `⌘⇧T` · `⌃Tab` / `⌘⌥←` `⌘⌥→` | Reopen closed tab · Switch editor tabs |
| `⌘⇧L` / `Ctrl+Shift+L` | Pause or resume live updates |
| `⌘B` / `Ctrl+B` | Toggle sidebar |
| `⌘1`–`⌘4` | Switch views (Files, Changes, Search, Git) |
| `⌃⌘P` / `⌃⌘W` (`Ctrl+Alt+P` / `W`) | Open project switcher / worktree switcher |
| `]` / `[` or `⌥↓` / `⌥↑` | Next / previous changed file in Changes |
| `R` | Mark file reviewed and advance to next unreviewed file |
| `N` / `P` or `F7` / `⇧F7` | Next / previous diff hunk |
| `M` · `V` | Cycle diff layout (`split` / `fluid` / `unified`) · Toggle diff since review |
| `←` / `→` · `⌘/⇧ + Click` (Git graph) | Step to parent / child commit · Select two commits to compare directly |
| `⌥Z` · `⌥B` | Toggle word wrap · Toggle blame gutter |
| `⌘S` · `⌘O` · `⌘N` · `⌘,` | Save · Add project · New window · Settings |

---

## Development

**Requirements:** Rust 1.85+ (edition 2024), Node 20+, pnpm 12+, `git`, and Xcode Command Line Tools (macOS) or Visual Studio C++ Build Tools + WebView2 (Windows).

```sh
pnpm install            # Install JS deps & Lefthook git hooks
pnpm dev                # Start Next.js dev server (:3300) + Tauri app with hot reload
pnpm check              # cargo fmt --check, clippy -D warnings, biome check, tsc --noEmit
pnpm format             # Auto-format Rust & TypeScript (rustfmt + Biome)
pnpm test               # Run Rust unit tests (cargo test) + web unit tests (node --test)
pnpm generate-types     # Regenerate web/src/generated from Rust ts-rs types
pnpm e2e                # Build e2e binary & run headless WebDriver tests (auto-starts web server)
pnpm build              # Build release bundle (set TAURI_SIGNING_PRIVATE_KEY or --no-bundle)
```

### Releasing

Normal pushes and regular pull requests to `main` never trigger a release:

1. Run **Prepare Release** in GitHub Actions (`.github/workflows/prepare-release.yml` — choose `patch`, `minor`, `major`, or a custom SemVer), or run `pnpm release <patch|minor|major|version>` locally to open a `release/v<version>` PR.
2. Review and merge the `Release v<version>` PR.

Merging a `release/v*` PR triggers [`.github/workflows/release.yml`](.github/workflows/release.yml): it runs the full CI gate ([`.github/workflows/ci.yml`](.github/workflows/ci.yml) on Ubuntu, macOS, and Windows), tags `v<version>`, builds **macOS (`aarch64`)** and **Windows (`x64`)** in parallel, generates release notes ([`.github/release.yml`](.github/release.yml) + commit fallback), publishes the signed release (`latest.json`), and updates `zhnd/homebrew-tap`.

- **Secrets:** `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if encrypted) for update signing; `HOMEBREW_TAP_DEPLOY_KEY` (or `HOMEBREW_TAP_TOKEN`) for syncing `zhnd/homebrew-tap` (override repo via `HOMEBREW_TAP_REPO`).
- **Repo settings:** Enable *"Allow GitHub Actions to create and approve pull requests"* under Actions settings so **Prepare Release** can open PRs automatically.

---

## Learn More

- Architecture & performance notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Repository guide for coding agents: [AGENTS.md](AGENTS.md)
- License: [MIT](LICENSE)

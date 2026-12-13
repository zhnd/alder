# Canopy

A desktop app (macOS) for git worktrees and the changes coding agents make in them. Agents edit the code; Canopy is for looking at it, with an editor for small fixes by hand:

- Add several git repositories (or plain folders, below) and keep them open side by side as project tabs at the left of the title bar: click one to switch (each project comes back to the worktree and page it showed last), the + after them lists every saved project and adds new ones (⌘O adds one from the folder dialog), and closing a project tab keeps the project in Canopy. After the project tabs, keep several of the shown repository's worktrees open as tabs; inactive worktree tabs still surface local unsent comments and files waiting for re-review at zero git cost. The ⌄ button after them opens another worktree, and shows beside each one the comments not yet sent to its agent and the files to review again; "统计各工作区的未提交改动" at its bottom counts each worktree's uncommitted files, once, when asked; closing a tab (its ×, a middle-click or the context menu) only hides it, and each worktree keeps its own page state. If the worktree you are looking at was removed (`git worktree remove`) or its project deleted, the next request about it (opening something, a reload) finds it and the view shows a notice with a button to close the tab or remove the project; nothing polls for it.
- A folder that is not in a git repository opens too, as a plain folder: its file tree, files, previews, content search and live updates work as in a repository (its `.gitignore` files still hide what they list), while everything about git is left out: the Changes and Git views, worktree tabs, blame and file history. If such a folder becomes a repository (`git init`), it opens as one the next time the window loads.
- File tree (gitignore-aware, filter by name, git status marks) and a syntax-highlighted code viewer. Images and PDFs show as such, and Markdown is rendered: tables, task lists, footnotes, GitHub alerts (`> [!NOTE]`), math (`$…$`, `$$…$$`), Mermaid diagrams and highlighted code blocks; relative links open the file, `#heading` links scroll, relative images load from the worktree. HTML written in Markdown is not rendered; Markdown and SVG switch between preview and source in the header.
- Create, rename and delete files and folders in the file tree: the + buttons at the top of the side bar or the right-click menu (new file / new folder, named in place), F2 to rename, ⌘⌫ to delete. Deleting moves to the Trash, so it can be put back; open tabs and unsaved edits follow a rename.
- Edit a file in place: the code view of a file in the Files view is also an editor (same highlighting and line numbers). ⌘S saves it; a tab with unsaved edits shows a dot and asks before it closes. While you have unsaved edits, a change the agent makes to the same file does not replace them, and saving never overwrites it silently: the header says "磁盘上已变更" and lets you overwrite or drop your edits. Auto-save (设置 → 编辑器, off by default) saves when the focus leaves the editor, or a second after you stop typing, and never over a file the agent changed meanwhile. Files that are not valid UTF-8 and past revisions stay read-only.
- Quick open (showing recently opened and changed files before you type; ⌘P or the 文件 menu), project-wide content search (with client-side path include/exclude filtering and expand/collapse all), find in file, Cmd+click to jump to a definition or an imported file, and per-window jump history (⌃- / ⌃⇧- or mouse back/forward buttons).
- Changes view: the files changed against HEAD (untracked files included) on the left, in groups as in VS Code's Source Control: "合并冲突" (conflicts), "暂存的改动" (staged) and "改动" (unstaged, with untracked files), each folding on its own, as a flat list or compacted directory tree with path filtering, a review progress bar, quick status filters (all, unreviewed, stale, commented), per-file reviewed checkmarks, and undoable reset, reviewed one diff at a time in a single-row header (⌥↓ / ⌥↑ or ] / [ to step files, R to mark reviewed and move on to the next unreviewed file — with a completion notice when every file is reviewed; change-block steppers and layout toggles sit in the diff's header, with secondary tools tucked into a compact overflow menu; a file whose only changes are whitespace says so while whitespace is ignored, with a button to show them). When an agent edits a reviewed file again, its mark turns into "待复审" (changed since reviewed, in amber) and the review shows only what changed since you marked it, from a copy of the file the app keeps in its data folder (V switches to the whole change against HEAD); if the file goes back to what you reviewed, the mark comes back. A file with both staged and unstaged changes is listed in both groups and, as in VS Code, each shows its own part: under "暂存的改动" the index against HEAD, under "改动" the working tree against the index (a line above the diff says which). Canopy only reads the index: it never stages or unstages. Lock files and generated code start folded behind a "显示 diff" button: the repository's `.gitattributes` decides when it marks a path `linguist-generated` (or `-linguist-generated`, to keep it open), otherwise the name does (`pnpm-lock.yaml`, `Cargo.lock`, `*.min.js`, `generated/`…). Which lines changed is worked out in the app's Rust core with git's diff algorithm, so the changes match what `git diff` shows, and a file changed on tens of thousands of lines is diffed in milliseconds. Three diff layouts: split (two columns padded to line up), fluid (after Kaleidoscope: each file as it is, scrolled together, with lines across a recessed gutter joining each change's two sides; a side without lines there shows a line where the change was removed from or goes to; unchanged regions fold behind "N 行未修改" in both columns at once, as in the other layouts; a file added or deleted shows its one side alone) and unified. Comments show in all three; in fluid they sit in the new file's column, and comments on removed lines show a quick switch banner to split. A changed image (here, and when opening a file of a commit or a branch comparison) is compared as a picture: side by side, swiped across (drag the handle over it), or one over the other with a slider for the new one's opacity. "暂停 / 继续实时更新" in the title bar, the 显示 menu (⌘⇧L), or the command palette holds live updates while you read: changes are still noted (a mark at the right of the title bar counts them; click it to resume) and appear when you resume. Review comments: hover a line of the diff and click the "+" beside its number (drag it to cover several lines) to write a comment for the agent; "建议修改" (⌘G) in the comment box writes a suggestion: the lines as they should read, shown under the comment and sent to the agent as "replace these lines with …". Comments follow their code as the agent edits: lines that moved take the comment along, and a comment whose lines were changed is listed above the diff as "已过时" (outdated) with the code it quoted. The "N 条评论" button in the review header (and in the title bar while viewing other routes) lists them all with code previews, jumps straight to the commented line on click, and copies the ticked ones as one prompt, with each file, line and the code it is about quoted, ready to paste into any agent. Copying removes the copied comments (the notice that follows can undo it); until then the app keeps them.
- Live updates: when an agent changes a file, the view refreshes. Only the paths that changed are checked again (git status and the file list are updated for them, not recomputed), so an agent writing files all the time costs Canopy a small part of one CPU core, even in a repository of tens of thousands of files.
- Git history, read-only, modeled on GitLens and WebStorm's Log:
  - The Git view puts a large commit graph in the middle (responsive columns for message, author, date and hash; the selected commit's details and changed files in a resizable, collapsible panel on the right), with repository info and file history in the side bar. The main area switches between the graph and a branch compare.
  - Commits open in a two-pane changeset dialog (collapsible file list/tree on the left, commit summary and diffs on the right); single files of a commit, compared files and old revisions open in the same dialog; closing it leaves the graph and the selection as they were.
  - Commit graph: branch lanes, merges, ref labels; current branch / local branches / all. Lanes that only pass by are folded so wide history stays readable. Keyboard navigation (↑↓, Enter) and context menus. A row above the commits shows the worktree's uncommitted changes and opens the Changes view. "折叠合并" (fold merges) follows first parents only (`git log --first-parent`): each merge is one row and the commits it brought in are left out.
  - Fork point: in the current branch's graph, the commits it shares with its base (origin/HEAD, main or master) are faded and the commit it forked from is marked, so an agent's own commits stand out; the toolbar shows how far it is ahead of and behind the base, and turns the fading off.
  - Search the graph by message, `@author`, `file:path`, `branch:name` or `#hash`.
  - Repository tab: local and remote branches (ahead / behind upstream, gone upstreams, checked out in a worktree), tags, stashes or contributors, one at a time, picked from a menu at the top so the list gets the whole side bar. Clicking a branch or a contributor filters the graph.
  - Compare: the current branch plus the working tree against a base branch, counted from where they forked (changed files on the left with reviewed and comment marks, commits on the right). Opening a compared file supports keyboard stepping (`[` / `]`), marking reviewed (`R`), and writing review comments on the new side. The base can be searched among tens of thousands of refs.
  - File history (follows renames), history of selected lines (`git log -L`), any file at any revision, blame gutter, and the hovered line's blame (author, time, commit summary) at the end of the line.

Canopy is a [Tauri](https://tauri.app) app: the Rust core reads the repositories, and the UI (a static Next.js export, bundled in the app) calls it directly, without an HTTP server. It runs on macOS 12 or later, on Apple silicon and Intel.

## Install and update

Install with [Homebrew](https://brew.sh) (recommended):

```sh
brew tap zhnd/tap
brew trust zhnd/tap
brew install --cask --no-quarantine canopy
```

Or download `Canopy_<version>_universal.dmg` from the [latest release](https://github.com/zhnd/canopy/releases/latest), open it and drag Canopy to Applications. Because the app is not notarized by Apple, a copy downloaded in a browser has macOS's quarantine flag set: run `xattr -dr com.apple.quarantine /Applications/Canopy.app` once (or open once, then click Open Anyway under System Settings → Privacy & Security).

Canopy then updates itself, without interrupting: shortly after it starts and every few hours it looks for a newer release and downloads it in the background. Once it is downloaded, a marked button at the foot of the activity bar (the left strip of view icons) restarts into the new version; left alone, the update is installed when you quit, so the next start is the new version. "Canopy → 检查更新…" in the menu bar looks at once and says in a dialog what it found. Run it from Applications: opened straight from the disk image, or from Downloads without moving it first (macOS then runs a read-only copy), it cannot replace itself, and says so when it starts. An update is downloaded from the GitHub release and checked against the signing key built into the app before it is installed.

One Canopy runs at a time: opening it again brings the running one forward.

## Usage

Click "添加项目…" (add project) to pick a folder (a git repository or any other folder) with the system dialog, or "输入路径…" to type or paste one; `~` works. "文件 → 新建窗口" (⌘N) opens another window, which can show another worktree.

Canopy changes a worktree only when you ask it to: saving a file you edited (⌘S), or creating, renaming or deleting (to the Trash) in the file tree; it never writes inside `.git` and never runs a git command that changes a repository. What it remembers lives in its data folder, `~/Library/Application Support/io.github.zhnd.canopy/`: `state/` holds one JSON file per kind of state (the project list in `projects.json`, the settings in `preferences.json`, open worktree tabs, each worktree's page state, review marks and comments), written shortly after each change and readable or editable by hand while the app is closed; `snapshots/` holds the copies of reviewed files. A development build (`pnpm dev`) keeps its own, in `dev/` inside that folder. The theme alone lives in the window's local storage, so the window opens in the right colors without a flash. A project whose folder is gone, or that git refuses to open, shows as missing, with a button to remove it. Which project, worktree, file or commit a window shows is kept per window; a new window, or the app started again, opens where you were last.

The installed app writes its log to `~/Library/Logs/io.github.zhnd.canopy/canopy.log`, started anew on each launch. Started with `RUST_LOG=canopy=debug`, it also logs how long each command took.

## Shortcuts (aligned with VS Code)

| Shortcut / action | Does |
|---|---|
| ⌘P | Quick open by file name; `name:42` opens at line 42; `>` runs a command, `#` and a commit id opens that commit |
| ⌘⇧P | Command palette: switch views, pause live updates, split / unified diffs, whitespace, change markers, diff colours, fold merges in the graph, wrap, blame, list / tree, side bar, settings |
| ⌃G | Go to line in the current file |
| ⌘⇧F | Search all files (match case, whole word, regex); "Find in Folder" from the explorer's context menu |
| ⌘F | Find in the current file or diff |
| ⌘ + click | Go to definition, or open the imported file |
| ⌃- / ⌃⇧- | Jump back / forward through visited files, lines and views (also mouse Back / Forward buttons) |
| ⌘W / ⌘⇧W | Close the active dialog, file tab or extra worktree tab (closes window when none left) / close window |
| ⌘⇧L | Pause or resume live updates (also the button at the right of the title bar) |
| F7 / ⇧F7 | Next / previous change in a diff |
| ⌥Z | Toggle word wrap |
| ⌥B | Blame gutter: author, date and commit title beside each block of lines, warmer colors for newer changes; click to see that commit's change to the file |
| ⌘O | Add a project (a repository or any folder) from the folder dialog and open it as a tab |
| ⌘, | Settings (also the gear button at the foot of the activity bar and the Canopy menu). Appearance: the theme (follow the system, light or dark) and how times show ("3 天前", a date, or date and time). Fonts: three fonts set apart: the UI font, the reading font of rendered Markdown (with its size and line height) and the code font (with its size, line height and ligatures), each picked from a searchable list: the bundled iA Writer fonts, the system's, every font installed on the machine, or any name typed in. Editor: word wrap, blame, tab width, and which editor "open in …" uses (VS Code, VS Code Insiders, Cursor, Windsurf, Zed, or none). Diffs: layout (split, fluid, unified), ignoring whitespace, context lines, the inline highlight (by word, by character, none), how changed lines are marked (coloured bars or `+` / `−`), the colours (green and red, or blue and orange for red-green colour blindness; the file lists follow), how strongly changed lines are tinted, changed-files list or tree. Changes apply at once, in every window |
| ⌘B | Show / hide the side bar (or click the active view's icon again) |
| ⌘⇧E / ⌃⇧G / ⌘⇧F / ⌘⇧H | Explorer / Changes / Search / Git (also ⌘1–⌘4) |
| ⌥↓ / ⌥↑ or ] / [ | Next / previous changed file in the Changes view |
| R | Changes view: mark the file reviewed and go to the next unreviewed one (again: unmark) |
| N / P | Changes view: next / previous change in the diff (like F7 / ⇧F7) |
| M | Changes view: step through the layouts: split, fluid, unified |
| V | Changes view, for a file changed since reviewed: only what changed since / the whole change |
| Click a line number, Shift + click | Select a line or a range. With lines selected, the header offers their history (`git log -L`) |
| Click / double-click a file | Click opens a preview tab (italic, replaced by the next file); double-click keeps it open |
| Right-click a file or folder | Open, show changes, find in folder, copy path, copy relative path, reveal in Finder, open in your editor (chosen in the settings) |
| Click a breadcrumb | List that folder's entries and jump |

## Development

```sh
pnpm install
pnpm dev                # the app in development: UI with hot reload, Rust rebuilt on change
pnpm exec dekit down    # stop the development stack
pnpm check              # rustfmt, clippy, Biome, tsc
pnpm format             # rustfmt + Biome, writing the fixes
pnpm test               # Rust and web unit tests
pnpm generate-types     # the front end's API types, from the Rust types (ts-rs)
pnpm build              # the release app and disk image (target/release/bundle)
```

`pnpm dev` starts two tasks with [dekit](https://dekit.run) (`dekit.yaml`) and opens its console: the Next.js dev server on http://127.0.0.1:3300, and `tauri dev`, which builds the app and opens its window on that server. The stack keeps running after you close the console, and `pnpm dev` reattaches. Editing the UI updates the window in place; editing `crates/` rebuilds and restarts the app. Right-click in the window and choose "Inspect Element" for the web inspector (development builds only).

`pnpm build` signs the update it makes, so it needs the updater's private key: `TAURI_SIGNING_PRIVATE_KEY` set to the key or its path (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if it has one). Without it, `pnpm build --no-bundle` checks the release build.

`pnpm install` also installs the git hooks ([Lefthook](https://lefthook.dev), `lefthook.yml`): Biome and rustfmt on the staged files (fixes are re-staged) and a check that the API types are regenerated before a commit, clippy and the TypeScript check before a push.

Requirements: macOS with the Xcode command line tools, Rust 1.85+ (edition 2024), Node 20+, pnpm and `git` on the PATH.

### Releasing

Normal pushes and regular pull requests to `main` never trigger a release. To publish a new version:

1. Run the **Prepare Release** workflow in GitHub Actions (`.github/workflows/prepare-release.yml`, picking `patch`, `minor`, `major`, or a custom version) — or run `pnpm release <patch|minor|major|version>` locally to create a `release/v<version>` branch with the bumped `Cargo.toml` / `Cargo.lock` and open a PR to `main`.
2. Review and merge the `Release v<version>` pull request.

Merging a `release/v*` pull request runs `.github/workflows/release.yml`, which gates on `.github/workflows/ci.yml`, tags `v<version>` on the merge commit, generates release notes (`.github/release.yml` PR categories with commit-list fallback), builds the universal macOS app, uploads the disk image, update (`Canopy.app.tar.gz`), signature, and `latest.json`, and publishes the release. Installed apps update from `latest.json` of the latest release. Pushing a `v*` tag directly or running **Release** via `workflow_dispatch` also works.

The workflow needs the repository secret `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has a password). The key pair was made with `pnpm tauri signer generate`; the public half is `plugins.updater.pubkey` in `crates/canopy/tauri.conf.json`. Keep the private key safe: without it no installed app accepts another update. (To let **Prepare Release** open pull requests automatically, enable "Allow GitHub Actions to create and approve pull requests" in the repository's Actions settings.)

To also update `Casks/canopy.rb` in `zhnd/homebrew-tap` automatically on each published release, configure either `HOMEBREW_TAP_DEPLOY_KEY` (a repository-scoped writable SSH deploy key on `zhnd/homebrew-tap`, preferred) or `HOMEBREW_TAP_TOKEN` (a fine-grained PAT with `Contents: Read and write` on `zhnd/homebrew-tap`; override the tap repository via the `HOMEBREW_TAP_REPO` variable if needed). Without either secret, the Homebrew step is skipped.

Design notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Notes for coding agents: [AGENTS.md](AGENTS.md).

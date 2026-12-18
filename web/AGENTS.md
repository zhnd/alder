# Alder Web Agent Guide

## Scope

- This file covers the front end under `web/`; shared rules (commands, product invariants, verification, commits) are in the root [`AGENTS.md`](../AGENTS.md).

## Layout And Modules

The structure follows the Next.js App Router docs ("store project files outside of `app`") and [zhnd/lumo](https://github.com/zhnd/lumo). Everything is under `web/src`:

| Folder               | Holds                                                                                                                                                     | May import                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `app/`               | routes (`layout.tsx` files, `page.tsx` files of a few lines) and what the root layout loads (`globals.css`)                                               | `modules/` entries; the root layout also `components/ui` and `lib/` (its providers) |
| `modules/<feature>/` | the code of one feature (`workbench`, `files`, `changes`, `search`, `git`)                                                                                | `api/`, `generated/`, `lib/`, `components/`, other modules' public surface (below)  |
| `components/`        | `ui/`: shadcn primitives, never edited (style them with `className` or CSS variables); a few generic pieces (`pane`, `virtual-list`, `list-context-menu`) | `lib/`                                                                              |
| `api/`               | the app's commands (`call` over Tauri's `invoke`), one file per area; query keys (`keys.ts`); shared `queryOptions` (`queries.ts`)                        | `generated/`                                                                        |
| `generated/`         | API types generated from Rust by ts-rs; never edited (`pnpm generate-types`)                                                                              |                                                                                     |
| `lib/`               | small shared helpers, the location store, global preferences, the saved-state storage                                                                     |                                                                                     |

`api/`, `components/`, `generated/` and `lib/` never import from `modules/`.

**A route is one module.** A page is `import { Git } from "@/modules/git"; export default function Page() { return <Git />; }`. A new view is a route under `app/(workbench)` plus a module whose entry renders `Panels` (from `modules/workbench`). The workbench (title bar, activity bar, dialog, overlays) is the `(workbench)` layout and the module `modules/workbench`.

**A module's files:**

```
modules/<feature>/
  index.tsx          the entry component (named export, PascalCase), UI only
  use-service.ts     the entry's hooks
  navigation.ts      hooks other modules may call (useOpenFile, useOpenCommit, ...), and its location parameters
  <name>-store.ts    zustand stores
  libs.ts, constants.ts, types.ts, use-<name>.ts   code shared by several of its components
  components/
    index.ts         re-exports, for use inside the module
    <kebab-name>/    one folder per component
```

**A module's public surface** — all another module may import:

- its entry (`@/modules/files`), for routes and the workbench only;
- its root files: `navigation.ts`, `*-store.ts` and other root hooks (`@/modules/workbench/worktree`, `@/modules/files/viewer`, ...);
- a component folder by path (`@/modules/files/components/diff-viewer`), never the `components` barrel: a barrel pulls every component into the importer's chunk, which breaks route splitting and the lazy overlays.

Never import another module's component internals (`use-service.ts`, `libs.ts`, `types.ts` inside a component folder). Within a module, import with relative paths (`./`, `../`); across modules and from shared folders, with `@/`.

**Modules talk through hooks and stores, never props.** A component does not take navigation callbacks or refs: it calls the owning module's hook (`useOpenFile()`, `useOpenCommit()`, `useShowFileHistory()`) or changes a store (`useSideBar`, `useRevealStore`, `useQuickOpenStore`). Each module owns its location parameters and is the only one to read them, through its hook: workbench `project`, `worktree` (`useWorktree`); files `path`, `line`, `oldPath`, `diff`, `source` (`useFileParams`); changes `change` (`useReviewedPath`); git `commit`, `detailPath`, `revision`, `compare`, `committedOnly` (`useDetailParams`). To change another module's parameters, call its navigation hook.

**A component is a folder** (kebab-case):

- `index.tsx`: renders only. No `useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, queries, store selectors or router hooks; it calls `useService(props)` and renders what it returns. A `memo` row stays `memo` here.
- `use-service.ts`: hooks, queries, store reads, handlers and effects only; exports one `useService`. Do not place non-trivial pure calculations in `use-service.ts` or custom `use-*.ts` hooks — extract them to `libs.ts`.
- `types.ts`: props and other types; no `enum` (`as const` objects).
- `libs.ts` (or `<name>-libs.ts` beside a standalone hook): pure functions, no hooks. All non-trivial pure calculations (layout/scroll geometry, row/tree building, search, filtering, indexing, selection/range math, neighbor/prefetch picking, formatting) must live here rather than inside `use-service.ts` or hooks, and must be covered by unit tests in a sibling `libs.test.ts` (or `<name>-libs.test.ts`, automatically run by `pnpm test`). `constants.ts`: constants (`UPPER_SNAKE_CASE` primitives, `as const` objects).
- A presentational component without hooks is just `index.tsx` (plus `types.ts` if its props are complex).

**Where code goes:** used by one component, in its folder; by several components of a module, at the module root; by several modules, in `lib/` or `components/` (generic UI) or the owning module's public surface.

**Stores:** one per concern, `<name>-store.ts` at the owning module's root (global preferences in `lib/state/preferences.ts`). A new persisted store must also join the hydration gate in `modules/workbench/use-service.ts` (`useHydrated`); otherwise the app renders before it has loaded and shows its defaults.

## State

- The app's data goes through TanStack Query with `staleTime: Infinity`, invalidated precisely by the change stream (`modules/workbench/events.ts`); no polling. Commands cannot be stopped once sent: do not pass `signal` to them (search alone cancels, by id). A component fetches what it shows itself (`useQuery`, shared definitions in `src/api/queries.ts`); never fetch at the top and pass data down.
- The address bar shows only the view (the route, `app/(workbench)`); nothing else goes in the URL. Where the window is (project, worktree, open file, dialog, ...) is the location store (`src/lib/state/location.ts`): per window in sessionStorage, the last place saved for new windows. A component reads the parameters it needs through its module's hook (`useLocationParam` inside). Navigate with `useNavigate()` (change parameters, and switch view in the same call), or `useOpenLocation()` to restore a saved place; `<Link href={route}>` for view switches. Do not add query parameters or read `useSearchParams`.
- The theme is the one setting outside the app's state files: next-themes keeps it in localStorage and applies it before the page draws (the state files load asynchronously, so the page would flash the other theme). Code views take the resolved theme as `themeType` (`useCodeThemeType` in `src/lib/highlight.tsx`), never `"system"`, which follows the operating system rather than the page.
- A saved store is one JSON file the app writes, `state/<name>.json` in its data folder (see Stores above). Follow the zustand docs: `persist` with `storage` (or `sharedStorage`) from `lib/state/storage.ts`, with data and actions in the store. Do not build your own persistence layer, and do not write migrations for versions that never shipped.
- persist's `set` writes storage on every call: actions check with `get()` first and call `set` only when something changed.
- The component that shows a piece of state subscribes to it with a selector; do not collect state in the workbench and pass it down. During render, get actions with `useXxx((s) => s.action)`; use `useXxx.getState()` only inside event handlers.
- With the React Compiler on, a hook that reads module-level data must return it from `useSyncExternalStore`'s snapshot; data read beside the call is memoized and never updates (a "recent change" label once never appeared). Similarly, `useVirtualizer` returns one mutable instance whose reference never changes (the compiler bails out of the hook calling `useVirtualizer`, not the component rendering it), so `use-service.ts` must call `virtual.getTotalSize()` and `virtual.getVirtualItems()` and return those values rather than returning `virtual` for `index.tsx` to call (otherwise the compiler memoizes `getTotalSize()` forever on the first render).
- `preferences` and `worktree-tabs` are shared by every window (`sharedStorage` in `lib/state/storage.ts`: after a write the app tells the other windows, which re-read the store); the other stores are "what this window is looking at". Anything the user expects to change everywhere at once must use `sharedStorage`: persist writes the whole record, so a window holding a stale copy undoes another window's change on its next write. The review marks, comments and project list are shared the same way.

## Components

- Biome formats and lints (`biome.json`, `pnpm format`); the pre-commit hook runs it on staged files. Ignore a rule only with a `biome-ignore` comment that says why.
- The workbench is client-only (loaded with `ssr: false` in the `(workbench)` layout), so no SSR workarounds; modules must still not touch browser APIs at import time, since the build imports them.
- Next.js 16 is newer than most training data: its docs ship in `node_modules/next/dist/docs/`; read the relevant page before using an API you are unsure of.
- Use third-party components the way their docs show; do not add your own event handling around Radix / shadcn components (a hand-made "create the hover card on hover" once left cards stuck open).
- Add shadcn components with `pnpm dlx shadcn@latest add <name>`. Behind an HTTP proxy the CLI may fail; unset `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` for it. It writes `from "cn"` and installs an unrelated `cn` package: change the import to `@/lib/utils` and run `pnpm remove cn`.
- Any list that can be long is virtual (`@tanstack/react-virtual` or `components/virtual-list`) with `memo` rows; a list's context menu is one shared `components/list-context-menu`, rows carry only `data-menu-key`.
- Text boxes are their own components using `lib/use-debounced-input.ts`, so a keystroke re-renders only the box.
- Other lazy components use `next/dynamic` with `ssr: false` (options an object literal): only `ssr: false` or `loading` gives one its own Suspense boundary; without it, loading it blanks the whole workbench.
- A CodeView item is re-rendered only when its `version` changes: anything that changes an item's diff (data, diff settings) must change its version (`diffVersion` in `src/lib/diff-options.ts`). Render options the highlight worker pool owns (`lineDiffType`, theme) are ignored on a view; set them on the pool (`setRenderOptions`, see `HighlightProvider`).
- Every `@pierre/diffs` code view needs `itemMetrics: { lineHeight }` with `lineHeight` from `useCodeLineHeight()` (`src/lib/state/preferences.ts`, the line height the settings chose) so virtual scrolling matches the CSS; otherwise long files cannot be scrolled to the end. Anything placed by line (the blame gutter) uses the same hook.

## Interaction And Visuals

- Interactions follow VS Code (shortcuts, preview tabs, context menus).
- The Git and Changes views own the main area; commits, files, compared files and revisions open in the dialog, and closing it leaves the list as it was.
- Neutral surfaces; show state with small marks (letters, dots, thin lines), never large tinted blocks. UI strings are currently Chinese; keep new strings consistent with the surrounding UI.

## Verification

- Check UI changes in the app's development window (see the root `AGENTS.md`); a plain browser at :3300 cannot call the app. The web inspector: right-click in the window, Inspect Element.
- Judge performance by main-thread long tasks and frame time; render counts are only a hint.
- For lane graph changes, compare the output with the unchanged version row by row (`rowShape` without lane positions must match the VS Code port).

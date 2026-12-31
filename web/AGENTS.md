# Alder Web Agent Guide

## Scope

Rules for `web/`. Shared commands, invariants, modularity limits, verification, and commit rules live in the root [`AGENTS.md`](../AGENTS.md).

## Layout And Module Boundaries

Next.js App Router with all application code under `web/src/`:

| Folder               | Responsibility                                                                                                                                                                        | Allowed imports                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `app/`               | Thin route entries (`page.tsx`, `layout.tsx`) and `globals.css`                                                                                                                       | `modules/` entries; root layout also `components/ui`, `lib/`               |
| `modules/<feature>/` | Feature domains: `workbench`, `files`, `changes`, `search`, `git`, `settings`                                                                                                         | `api/`, `generated/`, `lib/`, `components/`, other modules' public surface |
| `components/`        | Shared UI: `ui/` (unmodified shadcn primitives), `code-surface/` (Light-DOM code & diff views), `pane`, `virtual-list`, `list-context-menu`, `segmented`, `show-window`, `time-label` | `lib/`                                                                     |
| `api/`               | Tauri IPC wrappers (`call`), query keys (`keys.ts`), shared `queryOptions` (`queries.ts`)                                                                                             | `generated/`                                                               |
| `generated/`         | Rust-exported `ts-rs` types — never edit (`pnpm generate-types`)                                                                                                                      | —                                                                          |
| `lib/`               | Shared helpers, `syntax/` tokenizer & palette, `diff-options.ts`, `state/` stores                                                                                                     | `api/`, `generated/`                                                       |

`api/`, `components/`, `generated/`, and `lib/` never import from `modules/`.

**Module layout:**

```
modules/<feature>/
  index.tsx          Entry view (named PascalCase export), render only
  use-service.ts     Entry hooks & state orchestration
  navigation.ts      Cross-module navigation hooks and URL/location params
  <name>-store.ts    Zustand store (one per concern)
  libs.ts, constants.ts, types.ts, use-<name>.ts   Feature-shared helpers
  components/<kebab-name>/                         One folder per component
```

**Public surface & imports:**

- Across modules, import only: the module entry (`@/modules/files`, for routes/workbench), root hooks/stores (`navigation.ts`, `*-store.ts`), or a specific component folder (`@/modules/files/components/diff-viewer`).
- Never import another module's `components/index.ts` barrel (breaks route splitting and lazy overlays) or another component's internals (`use-service.ts`, `libs.ts`, `types.ts`).
- Use relative imports (`./`, `../`) inside a module and `@/` across modules or shared folders.
- **Modules talk through hooks and stores, never prop-drilled callbacks:** call owning navigation hooks (`useOpenFile`, `useOpenCommit`, `useShowFileHistory`) or stores (`useSideBar`, `useRevealStore`, `useQuickOpenStore`). Each module exclusively reads its own location params (`useWorktree`, `useFileParams`, `useReviewedPath`, `useDetailParams`).

**Component folder convention (kebab-case):**

- `index.tsx`: render only — no React state/effect/memo/query/store/router hooks; call `useService(props)` and render. Keep `memo` row components here.
- `use-service.ts`: hooks, queries, store selectors, handlers, effects; exports one `useService`. Never embed non-trivial pure calculations here.
- `libs.ts` (or `<name>-libs.ts` beside a hook): pure functions only, covered by sibling `libs.test.ts` (auto-discovered by `pnpm test`).
- `types.ts` / `constants.ts`: types (prefer `as const` objects over `enum`) and `UPPER_SNAKE_CASE` constants.
- Purely presentational components need only `index.tsx` (plus `types.ts` if props are complex).
- **No monolith components:** keep each file focused (**≤ 300 lines** target, **~400 lines** split trigger) by extracting sub-hooks (`use-*.ts`), pure helpers (`libs.ts`), or child components.

## State And Caching

- **TanStack Query (`staleTime: Infinity`):** freshness comes strictly from the change stream (`modules/workbench/events.ts`), never polling. Do not pass `signal` to Tauri commands (only `search` cancels, by ID). Components fetch their own data via `useQuery` / `api/queries.ts` rather than fetching at the top and passing props down.
- **Memory-bounded caches:** keep default `gcTime` tight (`20s`, `15–20s` for heavy file/diff/prefetch queries) and register any new heavy query root in `HEAVY_QUERY_ROOTS` (`events.ts`) so idle windows and departed worktrees reclaim multi-MB payloads cleanly.
- **Location store (`lib/state/location.ts`):** routes live in `app/(workbench)`; all other view state (`project`, `worktree`, `path`, `line`, `commit`, ...) lives in the per-window location store (`sessionStorage`). Navigate with `useNavigate()`, `useOpenLocation()`, or `<Link>`; never use URL query params or `useSearchParams`.
- **Persisted Zustand stores (`lib/state/storage.ts`):** one JSON file per store (`state/<name>.json`). Use `persist` with `storage` (window-local) or `sharedStorage` (synced across all windows: `preferences`, `projects`, `project-tabs`, `worktree-tabs`, `changes-reviewed`, `changes-comments`). Every persisted store must join the hydration gate in `modules/workbench/use-service.ts` (`useHydrated`). In actions, check `get()` before calling `set()` to avoid redundant disk writes.
- **Selectors:** subscribe with narrow selectors (`useXxx((s) => s.field)`). Read actions via selectors during render, and `useXxx.getState()` only inside event handlers.
- **Theme:** stored in `localStorage` via `next-themes` to prevent first-paint flash. Pass resolved theme (`useCodeThemeType` in `lib/highlight.tsx`), never `"system"`, to code views.
- **React Compiler pitfalls:**
  - Read module-level mutable state via `useSyncExternalStore`, never directly beside a hook.
  - Drain `useVirtualizer` (`getTotalSize()`, `getVirtualItems()`) inside `use-service.ts` and return plain values — never return the mutable `virtualizer` instance to `index.tsx`, or the compiler will memoize `getTotalSize()` forever.

## Rendering, Code Surfaces, And WebKit Performance

- **Light-DOM code surfaces (`components/code-surface/`):** all read-only code, split/unified/fluid diffs, and commit multi-diffs use `ViewportCode`, `ViewportDiff`, `ViewportFluidColumn`, and `ViewportMultiDiff` backed by the synchronous `@pierre/highlights` `ViewportTokenizer` (`lib/syntax/`) and the 75-slot CSS palette (`<style id="alder-syntax-palette">` updated by `HighlightProvider`).
- **Lazy `@pierre/diffs` edit surface:** `@pierre/diffs` is lazy-loaded (`next/dynamic`, `ssr: false`) **only** inside `EditableCodeView` while actively editing. It requires `itemMetrics: { lineHeight: useCodeLineHeight() }`, bumps `version` (`diffVersion`) on any diff/option change, and disposes its highlighter (`disposeHighlighter()`) shortly after the last edit surface unmounts.
- **WebKit GPU & memory guardrails:**
  - Never put `backdrop-blur` over scrolling code surfaces (creates huge Retina `@2x` offscreen `IOSurface` layers).
  - Do not use `content-visibility: auto` on direct-flow code chunks (`≤ 600` rows render directly in normal flow; `> 600` rows use quantized block windowing or `useVirtualizer`).
  - Keep virtualizer `overscan` bounded (`35` for dynamic code/diff rows, `50` for fixed block windows, `8–20` for sidebar/search lists) and dispose tokenizers cleanly on unmount (`ViewportTokenizer.dispose()`).
- **UI & tooling rules:**
  - Workbench is client-only (`ssr: false`), but never access browser globals at module import time.
  - Next.js 16 docs ship in `node_modules/next/dist/docs/`; check them before using unfamiliar APIs.
  - Do not wrap Radix/shadcn primitives with manual hover/open state. Add primitives via `pnpm dlx shadcn@latest add <name>` (unset `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` if behind a proxy; change `"cn"` imports to `@/lib/utils` and `pnpm remove cn`).
  - Isolate text inputs with `lib/use-debounced-input.ts` so keystrokes only re-render the input.
  - Use Biome (`pnpm format`); any `biome-ignore` comment must state why.

## Interaction, Visuals, And Verification

- Match VS Code idioms (shortcuts, preview tabs, context menus). `Changes` and `Git` own the main area; commits, files, comparisons, and revisions open in dialogs without losing list position.
- Keep surfaces neutral: communicate state with small marks (letters, dots, 2–3px bars), never heavy tinted blocks. Keep UI copy in natural Chinese consistent with surrounding views.
- Verify UI behavior inside the `pnpm dev` Tauri window (Inspect Element via right-click). Judge performance by main-thread long tasks, frame time, and live `vmmap --summary` on `WebContent` — render counts are only a hint.
- For git lane-graph changes, verify `rowShape` output row-by-row against the VS Code port.

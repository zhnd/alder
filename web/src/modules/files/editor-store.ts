import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { storage } from "@/lib/state/storage";
import { type ByWorktree, migrateByWorktree, patchWorktree } from "@/lib/state/worktrees";

import { useDraftStore } from "./draft-store";
import { isUnder, movedPath } from "./libs";

/** An editor tab; the one preview tab is replaced by the next file opened (VS Code). */
export type Tab = { path: string; preview: boolean };

type EditorState = {
  tabs: Tab[];
  recent: string[];
  /** Recently closed tabs (newest first), for ⌘⇧T reopen closed tab. */
  closed?: string[];
};

const INITIAL: EditorState = { tabs: [], recent: [], closed: [] };
const MAX_TABS = 12;
const MAX_RECENT = 8;
const MAX_CLOSED = 24;

function pushClosed(prev: string[] | undefined, paths: string[]): string[] {
  const drop = new Set(paths);
  return [...paths, ...(prev ?? []).filter((p) => !drop.has(p))].slice(0, MAX_CLOSED);
}

type EditorStore = {
  byWorktree: ByWorktree<EditorState>;
  /** A file became active: give it a tab (the preview slot unless already open) and a recent entry. */
  show: (worktree: string, path: string) => void;
  /** Keep a tab open (double-click in the tree or on the tab). */
  pin: (worktree: string, path: string) => void;
  close: (worktree: string, path: string) => void;
  closeOthers: (worktree: string, path: string) => void;
  closeRight: (worktree: string, path: string) => void;
  closeUnchanged: (worktree: string, changedPaths: ReadonlySet<string>) => void;
  closeAll: (worktree: string) => void;
  /** Pop the most recently closed tab not currently open (⌘⇧T). */
  popClosed: (worktree: string) => string | null;
  /** A file or folder was renamed: its tabs, recent, and closed entries follow. */
  movePath: (worktree: string, from: string, to: string) => void;
  /** Files or folders were deleted: drop their tabs, recent, and closed entries. */
  dropPaths: (worktree: string, paths: string[]) => void;
};

/**
 * Open tabs and recent files of each worktree. Tabs follow VS Code's preview
 * model: opening a file (a single click in the tree, a search hit, a jump)
 * shows it in the one preview tab, replacing the previous preview;
 * double-clicking pins it.
 */
export const useEditorStore = create<EditorStore>()(
  persist(
    (set, get) => {
      // every `set` is a storage write: only call it when something changed
      const update = (worktree: string, patch: (e: EditorState) => Partial<EditorState>) => {
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, patch);
        if (byWorktree) set({ byWorktree });
      };
      return {
        byWorktree: {},
        show: (worktree, path) =>
          update(worktree, (e) => {
            const patch: Partial<EditorState> = {};
            if (!e.tabs.some((t) => t.path === path)) {
              const previewAt = e.tabs.findIndex((t) => t.preview);
              const tabs =
                previewAt >= 0
                  ? e.tabs.map((t, i) => (i === previewAt ? { path, preview: true } : t))
                  : [...e.tabs, { path, preview: true }];
              while (tabs.length > MAX_TABS) {
                const drafts = useDraftStore.getState().drafts;
                // Never evict the active file or a tab with unsaved edits
                const victim = tabs.findIndex((t) => t.path !== path && !(`${worktree}\n${t.path}` in drafts));
                if (victim < 0) break;
                tabs.splice(victim, 1);
              }
              patch.tabs = tabs;
            }
            if (e.recent[0] !== path) patch.recent = [path, ...e.recent.filter((p) => p !== path)].slice(0, MAX_RECENT);
            if (e.closed?.includes(path)) patch.closed = e.closed.filter((p) => p !== path);
            return patch;
          }),
        pin: (worktree, path) =>
          update(worktree, (e) =>
            e.tabs.some((t) => t.path === path && t.preview)
              ? { tabs: e.tabs.map((t) => (t.path === path && t.preview ? { ...t, preview: false } : t)) }
              : {},
          ),
        close: (worktree, path) =>
          update(worktree, (e) =>
            e.tabs.some((t) => t.path === path)
              ? { tabs: e.tabs.filter((t) => t.path !== path), closed: pushClosed(e.closed, [path]) }
              : {},
          ),
        closeOthers: (worktree, path) =>
          update(worktree, (e) => {
            const dropped = e.tabs.filter((t) => t.path !== path).map((t) => t.path);
            if (dropped.length === 0) return {};
            return { tabs: e.tabs.filter((t) => t.path === path), closed: pushClosed(e.closed, dropped) };
          }),
        closeRight: (worktree, path) =>
          update(worktree, (e) => {
            const idx = e.tabs.findIndex((t) => t.path === path);
            if (idx < 0 || idx === e.tabs.length - 1) return {};
            const dropped = e.tabs.slice(idx + 1).map((t) => t.path);
            return { tabs: e.tabs.slice(0, idx + 1), closed: pushClosed(e.closed, dropped) };
          }),
        closeUnchanged: (worktree, changedPaths) =>
          update(worktree, (e) => {
            const dropped = e.tabs.filter((t) => !changedPaths.has(t.path)).map((t) => t.path);
            if (dropped.length === 0) return {};
            return {
              tabs: e.tabs.filter((t) => changedPaths.has(t.path)),
              closed: pushClosed(e.closed, dropped),
            };
          }),
        closeAll: (worktree) =>
          update(worktree, (e) => {
            if (e.tabs.length === 0) return {};
            return {
              tabs: [],
              closed: pushClosed(
                e.closed,
                e.tabs.map((t) => t.path),
              ),
            };
          }),
        popClosed: (worktree) => {
          const entry = get().byWorktree[worktree];
          if (!entry?.closed?.length) return null;
          const open = new Set(entry.tabs.map((t) => t.path));
          const idx = entry.closed.findIndex((p) => !open.has(p));
          if (idx < 0) return null;
          const target = entry.closed[idx];
          update(worktree, (e) => ({ closed: (e.closed ?? []).filter((p) => p !== target) }));
          return target;
        },
        movePath: (worktree, from, to) =>
          update(worktree, (e) => {
            const hit = (p: string) => isUnder(p, from);
            if (!e.tabs.some((t) => hit(t.path)) && !e.recent.some(hit) && !(e.closed ?? []).some(hit)) return {};
            return {
              tabs: e.tabs.map((t) => ({ ...t, path: movedPath(t.path, from, to) })),
              recent: e.recent.map((p) => movedPath(p, from, to)),
              closed: (e.closed ?? []).map((p) => movedPath(p, from, to)),
            };
          }),
        dropPaths: (worktree, paths) =>
          update(worktree, (e) => {
            const gone = (p: string) => paths.some((d) => isUnder(p, d));
            if (!e.tabs.some((t) => gone(t.path)) && !e.recent.some(gone) && !(e.closed ?? []).some(gone)) return {};
            return {
              tabs: e.tabs.filter((t) => !gone(t.path)),
              recent: e.recent.filter((p) => !gone(p)),
              closed: (e.closed ?? []).filter((p) => !gone(p)),
            };
          }),
      };
    },
    { name: "editor", version: 2, storage, migrate: migrateByWorktree },
  ),
);

/** Tabs and recent files of a worktree, with the active file kept in a tab. */
export function useEditorTabs(worktree: string | null, active: string | null) {
  const tabs = useEditorStore((s) => (worktree && s.byWorktree[worktree]?.tabs) || INITIAL.tabs);
  const recent = useEditorStore((s) => (worktree && s.byWorktree[worktree]?.recent) || INITIAL.recent);

  const show = useEditorStore((s) => s.show);
  const pin = useEditorStore((s) => s.pin);
  const close = useEditorStore((s) => s.close);
  const closeOthers = useEditorStore((s) => s.closeOthers);
  const closeRight = useEditorStore((s) => s.closeRight);
  const closeUnchanged = useEditorStore((s) => s.closeUnchanged);
  const closeAll = useEditorStore((s) => s.closeAll);

  useEffect(() => {
    if (worktree && active) show(worktree, active);
  }, [worktree, active, show]);

  return {
    tabs,
    recent,
    pin: (path: string) => worktree && pin(worktree, path),
    /** Close a tab; returns the tab to activate if it was the active one (null = none left). */
    close: (path: string): string | null | undefined => {
      const i = tabs.findIndex((t) => t.path === path);
      if (!worktree || i < 0) return undefined;
      close(worktree, path);
      const rest = tabs.filter((t) => t.path !== path);
      return path === active ? (rest[Math.min(i, rest.length - 1)]?.path ?? null) : undefined;
    },
    closeOthers: (path: string) => worktree && closeOthers(worktree, path),
    closeRight: (path: string) => worktree && closeRight(worktree, path),
    closeUnchanged: (changedPaths: ReadonlySet<string>) => worktree && closeUnchanged(worktree, changedPaths),
    closeAll: () => worktree && closeAll(worktree),
  };
}

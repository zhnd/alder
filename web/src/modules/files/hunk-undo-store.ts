import { create } from "zustand";

import { ApiError, api } from "@/api";

export type HunkUndoEntry = {
  id: string;
  label: string;
  before: string;
  after: string;
  at: number;
};

const MAX_PER_FILE = 20;
const EMPTY: HunkUndoEntry[] = [];

const fileKey = (worktree: string, path: string) => `${worktree}\0${path}`;

type HunkUndoStore = {
  byFile: Record<string, HunkUndoEntry[]>;
  push: (worktree: string, path: string, entry: Omit<HunkUndoEntry, "id" | "at">) => HunkUndoEntry;
  remove: (worktree: string, path: string, id: string) => void;
  clear: (worktree: string, path: string) => void;
};

/**
 * Session-scoped stack of reverted hunks per file so undo remains persistently
 * available in the header after the toast fades, with optimistic conflict checking
 * against concurrent Agent/external edits.
 */
export const useHunkUndoStore = create<HunkUndoStore>()((set) => ({
  byFile: {},
  push: (worktree, path, item) => {
    const entry: HunkUndoEntry = { ...item, id: crypto.randomUUID(), at: Date.now() };
    const k = fileKey(worktree, path);
    set((s) => ({
      byFile: {
        ...s.byFile,
        [k]: [...(s.byFile[k] ?? EMPTY), entry].slice(-MAX_PER_FILE),
      },
    }));
    return entry;
  },
  remove: (worktree, path, id) => {
    const k = fileKey(worktree, path);
    set((s) => {
      const prev = s.byFile[k];
      if (!prev) return s;
      const next = prev.filter((e) => e.id !== id);
      if (next.length === prev.length) return s;
      const copy = { ...s.byFile };
      if (next.length === 0) delete copy[k];
      else copy[k] = next;
      return { byFile: copy };
    });
  },
  clear: (worktree, path) => {
    const k = fileKey(worktree, path);
    set((s) => {
      if (!(k in s.byFile)) return s;
      const copy = { ...s.byFile };
      delete copy[k];
      return { byFile: copy };
    });
  },
}));

export function useFileHunkUndos(worktree: string, path: string): HunkUndoEntry[] {
  return useHunkUndoStore((s) => s.byFile[fileKey(worktree, path)] ?? EMPTY);
}

/**
 * Safely undo a previously reverted hunk using compare-and-swap (`expected = entry.after`).
 * Returns `"ok"`, `"conflict"` (Agent or external tool edited the file since), or `"error"`.
 */
export async function applyHunkUndo(
  worktree: string,
  path: string,
  entry: HunkUndoEntry,
): Promise<{ status: "ok" } | { status: "conflict" } | { status: "error"; message: string }> {
  try {
    await api.writeFile(worktree, path, entry.before, entry.after);
    useHunkUndoStore.getState().remove(worktree, path, entry.id);
    return { status: "ok" };
  } catch (err) {
    if (err instanceof ApiError && err.code === "file_changed") {
      useHunkUndoStore.getState().remove(worktree, path, entry.id);
      return { status: "conflict" };
    }
    return { status: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

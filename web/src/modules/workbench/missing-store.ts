import type { Query, QueryClient } from "@tanstack/react-query";
import { create } from "zustand";

import { ApiError, keys } from "@/api";

type MissingStore = {
  /** Worktrees a request found gone; their view shows a notice instead. */
  worktrees: string[];
  mark: (worktree: string) => void;
  clear: (worktree: string) => void;
};

/**
 * Worktrees deleted while Alder had them open. Nothing polls or checks for
 * that: the next request about one fails, and `noticeMissing` records it
 * here; a later request that succeeds (the worktree is back) clears it.
 * Not saved.
 */
export const useMissing = create<MissingStore>()((set, get) => ({
  worktrees: [],
  mark: (worktree) => {
    if (!get().worktrees.includes(worktree)) set({ worktrees: [...get().worktrees, worktree] });
  },
  clear: (worktree) => {
    if (get().worktrees.includes(worktree)) set({ worktrees: get().worktrees.filter((w) => w !== worktree) });
  },
}));

/**
 * Every failed query passes here (the QueryClient's cache `onError`). Every
 * worktree query key is `[kind, worktree, ...]`, so the key names the
 * missing worktree; either kind checks the project list again, so a deleted
 * project shows as such.
 */
/** Every successful query passes here: its worktree (the key's second item) exists. */
export function noticeFound(query: Query<unknown, unknown, unknown>) {
  const worktree = query.queryKey[1];
  if (typeof worktree === "string") useMissing.getState().clear(worktree);
}

export function noticeMissing(error: unknown, query: Query<unknown, unknown, unknown>, client: QueryClient) {
  if (!(error instanceof ApiError)) return;
  const worktree = query.queryKey[1];
  if (error.code === "worktree_missing" && typeof worktree === "string") useMissing.getState().mark(worktree);
  if (error.code === "worktree_missing" || error.code === "project_missing") {
    client.invalidateQueries({ queryKey: keys.projects });
  }
}

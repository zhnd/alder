import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { SearchOptions } from "@/api";

import { storage } from "@/lib/state/storage";
import { type ByWorktree, migrateByWorktree, patchWorktree } from "@/lib/state/worktrees";

export type SearchState = { q: string } & SearchOptions;

const INITIAL: SearchState = {
  q: "",
  regex: false,
  case_sensitive: false,
  whole_word: false,
  dir: null,
  path_filter: "",
  changed_only: false,
};

type SearchStore = {
  byWorktree: ByWorktree<SearchState>;
  update: (worktree: string, patch: Partial<SearchState>) => void;
};

/** The file content search of each worktree: query and options. */
export const useSearchStore = create<SearchStore>()(
  persist(
    (set, get) => ({
      byWorktree: {},
      // every `set` is a storage write: only call it when something changed
      update: (worktree, patch) => {
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, patch);
        if (byWorktree) set({ byWorktree });
      },
    }),
    { name: "search", version: 2, storage, migrate: migrateByWorktree },
  ),
);

/** One field of a worktree's search (or the whole state); re-renders only when it changes. */
export const useSearch = <T>(worktree: string | null, pick: (v: SearchState) => T): T =>
  useSearchStore((s) => pick((worktree && s.byWorktree[worktree]) || INITIAL));

export const updateSearch = (worktree: string | null, patch: Partial<SearchState>) => {
  if (worktree) useSearchStore.getState().update(worktree, patch);
};

/** A request to select the query box (⌘⇧F while the search view is already open). */
export const useSearchFocus = create<{ n: number }>()(() => ({ n: 0 }));
export const focusSearch = () => useSearchFocus.setState((s) => ({ n: s.n + 1 }));

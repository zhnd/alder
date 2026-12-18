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
  /** MRU content search history (newest first, capped at 25). */
  history: string[];
  update: (worktree: string, patch: Partial<SearchState>) => void;
  pushHistory: (query: string) => void;
};

const MAX_SEARCH_HISTORY = 25;

/** The file content search of each worktree: query, options, and MRU history. */
export const useSearchStore = create<SearchStore>()(
  persist(
    (set, get) => ({
      byWorktree: {},
      history: [],
      // every `set` is a storage write: only call it when something changed
      update: (worktree, patch) => {
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, patch);
        if (byWorktree) set({ byWorktree });
      },
      pushHistory: (query) => {
        const trimmed = query.trim();
        if (!trimmed) return;
        const cur = get().history ?? [];
        if (cur[0] === trimmed) return;
        set({ history: [trimmed, ...cur.filter((h) => h !== trimmed)].slice(0, MAX_SEARCH_HISTORY) });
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

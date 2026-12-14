// Content search.

import type { SearchResult } from "@/generated/SearchResult";

import { call } from "./client";

/** Search toggles, as the `search` command takes them. */
export type SearchOptions = {
  regex: boolean;
  case_sensitive: boolean;
  whole_word: boolean;
  /** Only files under this folder (root-relative); null = the whole worktree. */
  dir: string | null;
  /** Space/comma-separated path include/exclude tokens (e.g. `.tsx !test`), evaluated in Rust. */
  path_filter?: string;
  /** Restrict search strictly to working-tree changed files. */
  changed_only?: boolean;
};

export const searchApi = {
  /** Searching a large worktree takes a while: aborting `signal` stops the walk. */
  search: (worktree: string, q: string, o: SearchOptions, signal?: AbortSignal) => {
    const id = crypto.randomUUID();
    const cancel = () => void call("search_cancel", { id });
    signal?.addEventListener("abort", cancel, { once: true });
    return call<SearchResult>("search", { id, worktree, q, ...o }).finally(() =>
      signal?.removeEventListener("abort", cancel),
    );
  },
};

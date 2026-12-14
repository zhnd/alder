import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, keys, type SearchOptions } from "@/api";
import { useDebouncedInput } from "@/lib/use-debounced-input";
import { useOpenFile } from "@/modules/files/navigation";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { type SearchState, updateSearch, useSearch } from "../../search-store";
import type { Flag } from "../search-toggle/types";

export function useService() {
  const worktree = useOpenWorktree();
  const git = useIsGit();
  const openFile = useOpenFile();
  const onOpen = (path: string, line: number) => openFile(path, line);
  // the query and options are kept per worktree, so they survive reloads
  const state = useSearch(worktree, (s) => s);
  const patch = (next: Partial<SearchState>) => updateSearch(worktree, next);
  // typing is debounced in QueryInput & pathFilter; toggles apply at once
  const committedPathFilter = state.path_filter ?? "";
  const [pathFilterText, setPathFilterText, flushPathFilter] = useDebouncedInput(
    committedPathFilter,
    (v) => patch({ path_filter: v }),
    220,
  );
  const [pathFilterOpen, setPathFilterOpen] = useState(committedPathFilter.length > 0);
  const showPathFilter = pathFilterOpen || committedPathFilter.length > 0;
  const changedOnly = git && !!state.changed_only;

  const opts: SearchOptions = {
    regex: state.regex,
    case_sensitive: state.case_sensitive,
    whole_word: state.whole_word,
    dir: state.dir,
    path_filter: committedPathFilter.trim() || undefined,
    changed_only: changedOnly || undefined,
  };
  const q = state.q.trim();
  const result = useQuery({
    queryKey: keys.search(worktree, q, opts),
    // an aborted query cancels the search, which stops the walk (`api.search`)
    queryFn: ({ signal }) => api.search(worktree, q, opts, signal),
    enabled: q.length > 0,
    // Keep previous results only within the same worktree so switching worktrees never shows cross-worktree matches
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === worktree ? prev : undefined),
    retry: false,
  });

  const onToggle = (k: Flag) => patch({ [k]: !state[k] });
  const onClearDir = () => patch({ dir: null });
  const onToggleChangedOnly = () => patch({ changed_only: !state.changed_only });
  const togglePathFilter = () => {
    if (showPathFilter && pathFilterText) flushPathFilter("");
    setPathFilterOpen(!showPathFilter);
  };

  return {
    worktree,
    git,
    onOpen,
    state,
    opts,
    q,
    result,
    changedOnly,
    onToggleChangedOnly,
    pathFilterOpen: showPathFilter,
    pathFilter: pathFilterText,
    setPathFilter: setPathFilterText,
    clearPathFilter: () => flushPathFilter(""),
    flushPathFilter,
    togglePathFilter,
    onToggle,
    onClearDir,
  };
}

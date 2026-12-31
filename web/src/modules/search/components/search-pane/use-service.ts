import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { api, keys, type SearchOptions } from "@/api";
import { localizeRegexError } from "@/lib/regex-error";
import { useDebouncedInput } from "@/lib/use-debounced-input";
import { useOpenFile } from "@/modules/files/navigation";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { focusSearch, type SearchState, updateSearch, useSearch } from "../../search-store";
import type { Flag } from "../search-toggle/types";

/** Extract a concise localized single-line summary from verbose Rust grep-regex / path errors. */
function formatSearchError(raw: string, isRegex: boolean): string {
  if (isRegex && /regex|pattern|error:/i.test(raw)) {
    return `正则表达式无效：${localizeRegexError(raw)}`;
  }
  return raw.replace(/\s+/g, " ").trim();
}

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
  const pathFilterInputRef = useRef<HTMLInputElement>(null);
  const changedOnly = git && !!state.changed_only;

  // Focus path filter input whenever the user explicitly opens it
  const pendingFocusFilter = useRef(false);
  useEffect(() => {
    if (pathFilterOpen && pendingFocusFilter.current) {
      pendingFocusFilter.current = false;
      pathFilterInputRef.current?.focus();
    }
  }, [pathFilterOpen]);

  const opts: SearchOptions = {
    regex: state.regex,
    case_sensitive: state.case_sensitive,
    whole_word: state.whole_word,
    dir: state.dir,
    path_filter: committedPathFilter.trim() || undefined,
    changed_only: changedOnly || undefined,
  };
  // Preserve intentional whitespace queries (e.g. " return ")
  const q = state.q;
  const result = useQuery({
    queryKey: keys.search(worktree, q, opts),
    // an aborted query cancels the search, which stops the walk (`api.search`)
    queryFn: ({ signal }) => api.search(worktree, q, opts, signal),
    enabled: q.length > 0,
    gcTime: 5 * 60_000,
    // Keep previous results only within the same worktree so switching worktrees never shows cross-worktree matches
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === worktree ? prev : undefined),
    retry: false,
  });

  const onToggle = (k: Flag) => {
    patch({ [k]: !state[k] });
    focusSearch();
  };
  const onClearDir = () => patch({ dir: null });
  const onToggleChangedOnly = () => patch({ changed_only: !state.changed_only });
  const togglePathFilter = () => {
    const next = !pathFilterOpen;
    if (next) pendingFocusFilter.current = true;
    setPathFilterOpen(next);
  };
  const clearAllFilters = () => {
    flushPathFilter("");
    patch({ dir: null, changed_only: false, path_filter: "" });
  };

  // Match FindBar option shortcuts (⌥⌘C / ⌥⌘W / ⌥⌘R on macOS, Alt+C / Alt+W / Alt+R on Win/Linux)
  const onPaneKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const isMac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
    const wants = isMac ? e.altKey && e.metaKey && !e.ctrlKey : e.altKey && !e.metaKey && !e.ctrlKey;
    if (!wants || e.shiftKey) return;
    if (e.code === "KeyC") {
      e.preventDefault();
      onToggle("case_sensitive");
    } else if (e.code === "KeyW") {
      e.preventDefault();
      onToggle("whole_word");
    } else if (e.code === "KeyR") {
      e.preventDefault();
      onToggle("regex");
    }
  };

  const hasScopeFilters = !!(state.dir || changedOnly || committedPathFilter.trim());
  const headerHint = changedOnly
    ? "仅改动文件"
    : state.dir || committedPathFilter.trim()
      ? "已筛选范围"
      : "所有文件内容";
  const errorMessage = result.error ? formatSearchError(result.error.message, state.regex) : null;
  const isRegexError = !!(result.error && state.regex && /regex|pattern/i.test(result.error.message));
  const isMissingDirError = !!(
    result.error &&
    state.dir &&
    /not found|不存在|no such file/i.test(result.error.message)
  );

  return {
    worktree,
    git,
    onOpen,
    state,
    opts,
    q,
    result,
    headerHint,
    errorMessage,
    isRegexError,
    isMissingDirError,
    hasScopeFilters,
    changedOnly,
    onToggleChangedOnly,
    pathFilterOpen,
    pathFilterInputRef,
    pathFilter: pathFilterText,
    committedPathFilter: committedPathFilter.trim(),
    setPathFilter: setPathFilterText,
    clearPathFilter: () => flushPathFilter(""),
    flushPathFilter,
    togglePathFilter,
    clearAllFilters,
    onToggle,
    onClearDir,
    onPaneKeyDown,
    resultKey: `${worktree}|${q}|${JSON.stringify(opts)}`,
  };
}

import { type KeyboardEvent, useEffect, useRef } from "react";

import { useDebouncedInput } from "@/lib/use-debounced-input";

import { focusSearchResults, updateSearch, useSearch, useSearchFocus, useSearchStore } from "../../search-store";

export function useService(worktree: string, hasError?: boolean) {
  const ref = useRef<HTMLInputElement>(null);
  const focusRequest = useSearchFocus((s) => s.n);
  useEffect(() => {
    if (!focusRequest) return;
    ref.current?.focus();
    ref.current?.select();
  }, [focusRequest]);

  const q = useSearch(worktree, (s) => s.q);
  const history = useSearchStore((s) => s.history);
  const pushHistory = useSearchStore((s) => s.pushHistory);
  const historyIdx = useRef(-1);
  const draft = useRef("");

  // Reset history browsing cursor when switching worktrees
  // biome-ignore lint/correctness/useExhaustiveDependencies: worktree triggers reset intentionally
  useEffect(() => {
    historyIdx.current = -1;
    draft.current = "";
  }, [worktree]);

  const [text, setRawText, flush] = useDebouncedInput(
    q,
    (next) => {
      updateSearch(worktree, { q: next });
    },
    200,
  );
  const setText = (next: string) => {
    historyIdx.current = -1;
    setRawText(next);
  };
  const clear = () => {
    historyIdx.current = -1;
    flush("");
    ref.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (e.key === "Escape") {
      e.preventDefault();
      if (text.length > 0) {
        clear();
      } else {
        ref.current?.blur();
      }
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const alreadyCommitted = text === q && text.length > 0;
      flush();
      if (text && !hasError) pushHistory(text);
      if (alreadyCommitted && !hasError) focusSearchResults(true);
      return;
    }

    if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && history.length > 0) {
      e.preventDefault();
      if (historyIdx.current === -1) draft.current = text;
      let nextIdx = Math.min(history.length - 1, historyIdx.current + 1);
      // Skip history[0] on the very first ↑ if it already matches current text
      if (historyIdx.current === -1 && history[0] === text && history.length > 1) nextIdx = 1;
      historyIdx.current = nextIdx;
      flush(history[nextIdx]);
      return;
    }

    if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      if (historyIdx.current >= 0) {
        e.preventDefault();
        const nextIdx = historyIdx.current - 1;
        historyIdx.current = nextIdx;
        flush(nextIdx < 0 ? draft.current : history[nextIdx]);
      } else if (q.length > 0 && !hasError) {
        e.preventDefault();
        focusSearchResults(false);
      }
    }
  };

  const onBlur = () => {
    if (text.length >= 2 && !hasError) pushHistory(text);
  };

  return { ref, text, setText, clear, onKeyDown, onBlur, autoFocus: q.length === 0 || focusRequest > 0 };
}

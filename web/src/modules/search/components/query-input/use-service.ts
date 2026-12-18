import { type FocusEvent, type KeyboardEvent, useEffect, useRef } from "react";

import { useDebouncedInput } from "@/lib/use-debounced-input";

import { updateSearch, useSearch, useSearchFocus, useSearchStore } from "../../search-store";

export function useService(worktree: string) {
  const ref = useRef<HTMLInputElement>(null);
  const focusRequest = useSearchFocus((s) => s.n);
  useEffect(() => {
    if (focusRequest) ref.current?.select();
  }, [focusRequest]);
  const q = useSearch(worktree, (s) => s.q);
  const history = useSearchStore((s) => s.history);
  const pushHistory = useSearchStore((s) => s.pushHistory);
  const historyIdx = useRef(-1);
  const draft = useRef("");

  const [text, setRawText, flush] = useDebouncedInput(
    q,
    (next) => {
      updateSearch(worktree, { q: next });
      if (next.trim().length >= 2) pushHistory(next);
    },
    200,
  );
  const setText = (next: string) => {
    historyIdx.current = -1;
    setRawText(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      flush();
      if (text.trim()) pushHistory(text);
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.altKey && !e.metaKey && !e.ctrlKey && history.length > 0) {
      e.preventDefault();
      if (e.key === "ArrowUp") {
        if (historyIdx.current === -1) draft.current = text;
        const nextIdx = Math.min(history.length - 1, historyIdx.current + 1);
        historyIdx.current = nextIdx;
        const val = history[nextIdx];
        setRawText(val);
        updateSearch(worktree, { q: val });
      } else if (historyIdx.current >= 0) {
        const nextIdx = historyIdx.current - 1;
        historyIdx.current = nextIdx;
        const val = nextIdx < 0 ? draft.current : history[nextIdx];
        setRawText(val);
        updateSearch(worktree, { q: val });
      }
    }
  };
  const onFocus = (e: FocusEvent<HTMLInputElement>) => e.currentTarget.select();
  return { ref, text, setText, onKeyDown, onFocus };
}

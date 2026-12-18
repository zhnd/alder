import { type KeyboardEvent, useMemo, useRef, useState } from "react";

import { useDebouncedInput } from "@/lib/use-debounced-input";

import { parseLogQuery, replaceQueryDatePreset } from "../../git-links";
import { updateGitView, useGitView } from "../../git-view-store";

export function useService({ worktree }: { worktree: string }) {
  const query = useGitView(worktree, (s) => s.graphQuery);
  const [text, setText, flush] = useDebouncedInput(query, (graphQuery) => updateGitView(worktree, { graphQuery }), 300);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseLogQuery(text), [text]);
  const activeSince = parsed.since ?? null;
  const hasDate = Boolean(parsed.since || parsed.until);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") flush();
    if (e.key === "Escape") flush("");
  };
  const clear = () => flush("");

  const applyDate = (value: string | null) => {
    const next = replaceQueryDatePreset(text, value);
    flush(next);
    setOpen(false);
  };

  const insertToken = (token: string) => {
    const trimmed = text.trimEnd();
    const next = trimmed ? `${trimmed} ${token}` : token;
    setText(next);
    setOpen(false);
    // focus after popover closes
    setTimeout(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    }, 0);
  };

  return { text, setText, onKeyDown, clear, open, setOpen, inputRef, activeSince, hasDate, applyDate, insertToken };
}

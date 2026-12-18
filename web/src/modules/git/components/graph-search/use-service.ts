import { type KeyboardEvent, useMemo, useRef, useState } from "react";

import { useDebouncedInput } from "@/lib/use-debounced-input";

import { parseLogQuery, replaceQueryDatePreset } from "../../git-links";
import { updateGitView, useGitView } from "../../git-view-store";

export const DATE_PRESETS = [
  { label: "今天", value: "1 day ago" },
  { label: "近 7 天", value: "7 days ago" },
  { label: "近 30 天", value: "30 days ago" },
  { label: "近 90 天", value: "90 days ago" },
] as const;

export const QUERY_TOKENS = [
  { label: "@作者", token: "@", hint: "按提交者筛选" },
  { label: "file:", token: "file:", hint: "按文件或目录路径" },
  { label: "diff:", token: "diff:", hint: "按改动内容字面量 (-S)" },
  { label: "diff~:", token: "diff~:", hint: "按改动内容正则 (-G)" },
  { label: "branch:", token: "branch:", hint: "按分支历史" },
  { label: "#提交号", token: "#", hint: "按 SHA 定位" },
] as const;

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

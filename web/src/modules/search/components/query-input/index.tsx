"use client";

import { InputGroupInput } from "@/components/ui/input-group";

import type { QueryInputProps } from "./types";
import { useService } from "./use-service";

/** The query box: keystrokes stay here; the search runs once typing pauses (or on Enter). */
export function QueryInput({ worktree }: QueryInputProps) {
  const { ref, text, setText, onKeyDown, onFocus, onBlur } = useService(worktree);
  return (
    <InputGroupInput
      ref={ref}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder="搜索（↑↓ 历史）"
      aria-label="搜索文件内容"
      spellCheck={false}
      // opening the search view means typing a query (VS Code)
      autoFocus
      onFocus={onFocus}
      onBlur={onBlur}
      className="font-mono text-[13px]"
    />
  );
}

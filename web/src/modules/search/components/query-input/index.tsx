"use client";

import { X } from "lucide-react";

import { InputGroupInput } from "@/components/ui/input-group";

import type { QueryInputProps } from "./types";
import { useService } from "./use-service";

/** The query box: keystrokes stay here; the search runs once typing pauses (or on Enter). */
export function QueryInput({ worktree, invalid }: QueryInputProps) {
  const { ref, text, setText, clear, onKeyDown, onBlur, autoFocus } = useService(worktree, invalid);
  return (
    <>
      <InputGroupInput
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        placeholder="搜索（↑↓ 历史）"
        aria-label="搜索文件内容"
        aria-invalid={invalid || undefined}
        spellCheck={false}
        autoFocus={autoFocus}
        className="font-mono text-[13px]"
      />
      {text.length > 0 && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={clear}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
    </>
  );
}

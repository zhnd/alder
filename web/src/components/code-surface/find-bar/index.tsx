"use client";

import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X } from "lucide-react";

import { cn } from "@/lib/utils";

import type { FindBarProps } from "./types";
import { useService } from "./use-service";

const TOGGLE =
  "flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground aria-pressed:bg-signal-soft aria-pressed:text-signal";

/** Floating in-viewer find bar (⌘F), shared by viewport code and diff views. */
export function FindBar(props: FindBarProps) {
  const { open, options, matchCount, activeIndex, invalidRegex, truncated, onChange, onStep, onClose } = props;
  const { inputRef, onKeyDown, toggle } = useService(props);
  if (!open) return null;

  const status = invalidRegex
    ? "正则无效"
    : !options.query
      ? ""
      : matchCount === 0
        ? "无结果"
        : `第 ${activeIndex + 1} 项，共 ${matchCount}${truncated ? "+" : ""} 项`;

  return (
    <div
      data-search-panel=""
      className="absolute top-2 right-4 z-20 flex items-center gap-1 rounded-lg border bg-popover px-2 py-1 text-[12.5px] shadow-md"
    >
      <input
        ref={inputRef}
        type="text"
        value={options.query}
        onChange={(e) => onChange({ ...options, query: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="查找"
        aria-label="查找"
        className={cn(
          "h-6 w-48 bg-transparent px-1 text-[12.5px] outline-none placeholder:text-muted-foreground",
          invalidRegex && "text-destructive",
        )}
      />
      <button
        type="button"
        aria-label="区分大小写"
        title="区分大小写"
        aria-pressed={options.matchCase}
        onClick={() => toggle("matchCase")}
        className={TOGGLE}
      >
        <CaseSensitive className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="全字匹配"
        title="全字匹配"
        aria-pressed={options.wholeWord}
        onClick={() => toggle("wholeWord")}
        className={TOGGLE}
      >
        <WholeWord className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="使用正则表达式"
        title="使用正则表达式"
        aria-pressed={options.regex}
        onClick={() => toggle("regex")}
        className={TOGGLE}
      >
        <Regex className="size-3.5" />
      </button>
      {status && (
        <span className="min-w-16 px-1 text-right text-[11.5px] text-muted-foreground tabular-nums">{status}</span>
      )}
      <button
        type="button"
        aria-label="上一个匹配项"
        title="上一个匹配项"
        disabled={matchCount === 0}
        onClick={() => onStep(-1)}
        className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground disabled:opacity-40"
      >
        <ChevronUp className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="下一个匹配项"
        title="下一个匹配项"
        disabled={matchCount === 0}
        onClick={() => onStep(1)}
        className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground disabled:opacity-40"
      >
        <ChevronDown className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="关闭"
        title="关闭"
        onClick={onClose}
        className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

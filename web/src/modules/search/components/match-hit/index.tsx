"use client";

import { memo } from "react";

import { cn } from "@/lib/utils";

import { Marked } from "../marked";
import type { MatchHitProps } from "./types";

export const MatchHit = memo(function MatchHit({ path, match: m, active, onOpen }: MatchHitProps) {
  return (
    <button
      type="button"
      data-menu-key={`${path}\0${m.line}`}
      onClick={() => onOpen(path, m.line)}
      title={`${path}:${m.line}\n${m.text.trim()}`}
      className={cn(
        "flex h-6 w-full items-center gap-2 rounded-md pr-2 pl-6 text-left font-mono text-[12.5px] hover:bg-chrome-hover",
        active && "bg-signal-soft hover:bg-signal-soft",
      )}
    >
      <span className="min-w-8 shrink-0 text-right text-[11.5px] text-muted-foreground tabular-nums">{m.line}</span>
      <span className="min-w-0 flex-1 truncate whitespace-pre text-foreground/75">
        <Marked text={m.text} ranges={m.ranges} />
      </span>
      {m.ranges.length > 1 && (
        <span
          className="shrink-0 rounded bg-chrome-active px-1 font-sans text-[10px] text-muted-foreground tabular-nums"
          title={`此行共有 ${m.ranges.length} 处匹配`}
        >
          ×{m.ranges.length}
        </span>
      )}
    </button>
  );
});

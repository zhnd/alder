"use client";

import { memo } from "react";

import { cn } from "@/lib/utils";

import { Marked } from "../marked";
import type { MatchHitProps } from "./types";

export const MatchHit = memo(function MatchHit({ path, match: m, active, onOpen }: MatchHitProps) {
  return (
    <button
      type="button"
      onClick={() => onOpen(path, m.line)}
      className={cn(
        "flex h-6 w-full items-center gap-2 rounded-md pr-2 pl-6 text-left font-mono text-[12.5px] hover:bg-chrome-hover",
        active && "bg-signal-soft hover:bg-signal-soft",
      )}
    >
      <span className="w-8 shrink-0 text-right text-[11.5px] text-muted-foreground tabular-nums">{m.line}</span>
      <span className="truncate whitespace-pre text-foreground/75">
        <Marked text={m.text} ranges={m.ranges} />
      </span>
    </button>
  );
});

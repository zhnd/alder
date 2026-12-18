"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { memo } from "react";

import type { FileHitProps } from "./types";

export const FileHit = memo(function FileHit({ file: f, open, onToggle }: FileHitProps) {
  const slash = f.path.lastIndexOf("/");
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      data-menu-key={f.path}
      aria-expanded={open}
      onClick={() => onToggle(f.path)}
      title={f.path}
      className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-chrome-hover"
    >
      <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
      {/* the folder only shows when at least a few characters of it fit: otherwise it wraps out of sight */}
      <span className="flex h-7 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden leading-7">
        <span className="min-w-0 max-w-full truncate font-medium">{f.path.slice(slash + 1)}</span>
        {slash > 0 && (
          <span className="min-w-16 flex-1 basis-0 truncate text-left text-xs text-muted-foreground [direction:rtl]">
            {`‎${f.path.slice(0, slash)}`}
          </span>
        )}
      </span>
      <span className="ml-auto shrink-0 rounded-full bg-chrome-active px-1.5 text-[11px] text-muted-foreground tabular-nums">
        {f.matches.length}
      </span>
    </button>
  );
});

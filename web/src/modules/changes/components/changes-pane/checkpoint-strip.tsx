"use client";

import { Flag, X } from "lucide-react";

import type { CheckpointSummary } from "@/api";
import { cn } from "@/lib/utils";

const CHIP_BTN =
  "flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] tabular-nums transition-colors hover:bg-chrome-hover";

type Props = {
  checkpoints: CheckpointSummary[];
  checkpointId: string | null;
  onSelect: (id: string | null) => void;
  onDrop: (id: string) => void;
};

/** Horizontal strip for switching Changes between HEAD and captured agent-turn checkpoints. */
export function CheckpointStrip({ checkpoints, checkpointId, onSelect, onDrop }: Props) {
  if (checkpoints.length === 0) return null;
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-border/60 px-2.5 py-1.5 [scrollbar-width:none]">
      <button
        type="button"
        onClick={() => onSelect(null)}
        aria-pressed={checkpointId === null}
        className={cn(
          CHIP_BTN,
          checkpointId === null
            ? "bg-chrome-active font-medium text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        相对 HEAD
      </button>
      {checkpoints.slice(0, 6).map((cp) => {
        const active = checkpointId === cp.id;
        return (
          <span
            key={cp.id}
            className={cn(
              "group/cp flex h-5 shrink-0 items-center rounded transition-colors",
              active ? "bg-signal-soft text-signal" : "text-muted-foreground hover:bg-chrome-hover",
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(active ? null : cp.id)}
              aria-pressed={active}
              title={`查看自「${cp.label}」以来的所有文件改动`}
              className={cn("flex h-5 items-center gap-1 px-1.5 text-[11.5px]", active && "font-medium")}
            >
              <Flag className="size-2.5 shrink-0" />
              <span className="max-w-28 truncate">{cp.label}</span>
            </button>
            <button
              type="button"
              aria-label={`删除 ${cp.label}`}
              title="删除检查点"
              onClick={() => onDrop(cp.id)}
              className="mr-0.5 flex size-4 items-center justify-center rounded opacity-0 hover:bg-chrome-active hover:text-foreground group-hover/cp:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-2.5" />
            </button>
          </span>
        );
      })}
    </div>
  );
}

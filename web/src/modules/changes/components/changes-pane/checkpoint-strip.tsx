"use client";

import { ChevronDown, Flag, Trash2, X } from "lucide-react";

import type { CheckpointSummary } from "@/api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const CHIP_BTN =
  "flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] tabular-nums transition-colors hover:bg-chrome-hover";

const MAX_VISIBLE = 6;

type Props = {
  checkpoints: CheckpointSummary[];
  checkpointId: string | null;
  onSelect: (id: string | null) => void;
  onDrop: (id: string) => void;
};

/** Horizontal strip for switching Changes between HEAD and captured agent-turn checkpoints. */
export function CheckpointStrip({ checkpoints, checkpointId, onSelect, onDrop }: Props) {
  if (checkpoints.length === 0) return null;

  // Keep the active checkpoint always visible even if it falls beyond MAX_VISIBLE
  const visible = checkpoints.slice(0, MAX_VISIBLE);
  const overflow = checkpoints.slice(MAX_VISIBLE);
  if (checkpointId && !visible.some((c) => c.id === checkpointId)) {
    const activeIdx = overflow.findIndex((c) => c.id === checkpointId);
    if (activeIdx >= 0) {
      const [activeCp] = overflow.splice(activeIdx, 1);
      const displaced = visible.pop();
      visible.push(activeCp);
      if (displaced) overflow.unshift(displaced);
    }
  }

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
      {visible.map((cp) => {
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
      {overflow.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(CHIP_BTN, "text-muted-foreground hover:text-foreground")}>
              +{overflow.length}
              <ChevronDown className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {overflow.map((cp) => (
              <DropdownMenuItem
                key={cp.id}
                onSelect={() => onSelect(cp.id)}
                className="flex items-center justify-between gap-2"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <Flag className="size-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{cp.label}</span>
                </span>
                <button
                  type="button"
                  aria-label={`删除 ${cp.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDrop(cp.id);
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:bg-chrome-active hover:text-foreground"
                >
                  <Trash2 className="size-3" />
                </button>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

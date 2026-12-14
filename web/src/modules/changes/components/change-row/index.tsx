"use client";

import { Check, History, MessageSquare } from "lucide-react";
import { memo } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { MARK } from "./constants";
import type { ChangeRowProps } from "./types";

export const ChangeRow = memo(function ChangeRow({
  menuKey,
  change: c,
  group,
  kind,
  depth = 0,
  showDir = true,
  selected,
  reviewed,
  stale,
  comments,
  touchedAt: at,
  onOpen,
  onToggleReviewed,
}: ChangeRowProps) {
  const m = MARK[kind];
  const slash = c.path.lastIndexOf("/");
  return (
    <div
      data-menu-key={menuKey}
      className={cn(
        "group flex h-7 w-full items-center rounded-md pr-1 hover:bg-chrome-hover",
        selected && "bg-signal-soft hover:bg-signal-soft",
      )}
    >
      <button
        type="button"
        role="option"
        aria-selected={selected}
        onClick={() => onOpen(c, group)}
        title={c.old_path && kind === "renamed" ? `${c.old_path} → ${c.path}` : c.path}
        style={{ paddingLeft: 8 + depth * 12 }}
        className={cn("flex h-7 min-w-0 flex-1 items-center gap-2 pr-1 text-left", reviewed && "opacity-55")}
      >
        <span className={cn("w-3 shrink-0 font-mono text-[11.5px] font-semibold", m.tone)} title={m.label}>
          {m.letter}
        </span>
        {/* in flat list, the folder only shows when at least a few characters fit */}
        <span className="flex h-7 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden leading-7">
          <span
            className={cn("min-w-0 max-w-full truncate", kind === "deleted" && "text-muted-foreground line-through")}
          >
            {c.path.slice(slash + 1)}
          </span>
          {showDir && slash > 0 && (
            <span className="min-w-16 flex-1 basis-0 truncate text-left text-xs text-muted-foreground [direction:rtl]">
              {`‎${c.path.slice(0, slash)}`}
            </span>
          )}
        </span>
      </button>
      {comments > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="mr-1 flex shrink-0 items-center gap-0.5 text-[11.5px] text-signal tabular-nums">
              <MessageSquare className="size-3" />
              {comments}
            </span>
          </TooltipTrigger>
          <TooltipContent>{comments} 条评论</TooltipContent>
        </Tooltip>
      )}
      {stale && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="mr-1 flex shrink-0 text-caution">
              <History className="size-3" />
            </span>
          </TooltipTrigger>
          <TooltipContent>审阅后 agent 又改过：打开可只看这之后的改动</TooltipContent>
        </Tooltip>
      )}
      {at && (
        // keyed by time so a new touch restarts the fade
        <span
          key={at}
          className="touch-dot mr-1 size-1.5 shrink-0 rounded-full bg-signal"
          title="agent 刚刚修改了这个文件"
        />
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={reviewed ? `取消已审阅 ${c.path}` : `标记已审阅 ${c.path}`}
            aria-pressed={reviewed}
            onClick={() => onToggleReviewed(c)}
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-chrome-active hover:text-foreground",
              reviewed ? "text-git-add opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
            )}
          >
            <Check className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{reviewed ? "已审阅（点击取消）" : "标记为已审阅"}</TooltipContent>
      </Tooltip>
    </div>
  );
});

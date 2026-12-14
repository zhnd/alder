"use client";

import { Check, ChevronDown, ChevronRight, Folder } from "lucide-react";
import { memo } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { ChangeDir, ChangeGroup } from "../../types";

type Props = {
  menuKey: string;
  dir: ChangeDir;
  group: ChangeGroup;
  depth: number;
  open: boolean;
  allReviewed: boolean;
  onToggle: (group: ChangeGroup, path: string) => void;
  onToggleReviewed: (dir: ChangeDir, reviewed: boolean) => void;
};

/** One collapsible folder row in the Changes tree view, with hover batch-review checkmark. */
export const ChangeDirRow = memo(function ChangeDirRow({
  menuKey,
  dir,
  group,
  depth,
  open,
  allReviewed,
  onToggle,
  onToggleReviewed,
}: Props) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div data-menu-key={menuKey} className="group flex h-7 w-full items-center rounded-md pr-1 hover:bg-chrome-hover">
      <button
        type="button"
        onClick={() => onToggle(group, dir.path)}
        title={dir.path}
        style={{ paddingLeft: 8 + depth * 12 }}
        className={cn(
          "flex h-7 min-w-0 flex-1 items-center gap-1.5 pr-1 text-left text-[13px] text-muted-foreground hover:text-foreground",
          allReviewed && "opacity-55",
        )}
      >
        <Chevron className="size-3.5 shrink-0 opacity-70" />
        <Folder className="size-3.5 shrink-0 opacity-70" />
        <span className="truncate">{dir.name}</span>
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={allReviewed ? `取消目录 ${dir.path} 下全部已审阅` : `将目录 ${dir.path} 下全部标为已阅`}
            aria-pressed={allReviewed}
            onClick={() => onToggleReviewed(dir, !allReviewed)}
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-chrome-active hover:text-foreground",
              allReviewed ? "text-git-add opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
            )}
          >
            <Check className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{allReviewed ? "此目录下已全部审阅（点击取消）" : "将此目录下全部文件标为已阅"}</TooltipContent>
      </Tooltip>
    </div>
  );
});

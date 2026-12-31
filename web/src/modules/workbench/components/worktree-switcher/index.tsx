"use client";

import { ChevronDown, FileDiff, History, Lock, MessageSquare } from "lucide-react";

import type { Worktree } from "@/api";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { WIDGET } from "../../constants";
import { worktreeLabel } from "../../libs";
import { worktreeLocation } from "./libs";
import type { WorktreeSwitcherProps } from "./types";
import { useService } from "./use-service";

/** A small mark after the branch name; never shrinks, the name truncates first. */
const TAG =
  "shrink-0 rounded bg-chrome-hover px-1 font-sans text-[11px] leading-4 whitespace-nowrap text-muted-foreground";

/**
 * Every worktree of the project, to open one as a tab: the open ones first
 * (the shown one checked), then the others. Each row is the branch and,
 * below, where the worktree lives.
 */
export function WorktreeSwitcher(props: WorktreeSwitcherProps) {
  const { worktree } = props;
  const { open, setOpen, count, opened, others, mainPath, select, pending, counting, countUncommitted, uncommitted } =
    useService(props);

  const row = (w: Worktree) => {
    const left = pending(w.path);
    const dirty = uncommitted(w.path);
    return (
      <CommandItem
        key={w.path}
        value={`${worktreeLabel(w)} ${w.path}`}
        disabled={w.prunable}
        data-checked={w.path === worktree}
        onSelect={() => select(w.path)}
        className="gap-3 px-2.5 py-2"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={cn("truncate font-mono text-[13px]", w.path === worktree && "font-semibold")}>
              {worktreeLabel(w)}
            </span>
            {w.is_main && <span className={TAG}>主</span>}
            {w.detached && !w.branch && <span className={TAG}>分离</span>}
            {w.prunable && (
              <span className={cn(TAG, "text-caution")} title="目录已从磁盘删除，可运行 git worktree prune 清理">
                已删除
              </span>
            )}
            {w.locked && <Lock className="size-3 text-muted-foreground" aria-label="已锁定" />}
          </span>
          {/* cut from the left: the end of a path tells worktrees apart */}
          <span
            className="truncate text-left font-mono text-[11.5px] text-muted-foreground [direction:rtl]"
            title={w.path}
          >
            <bdi>{worktreeLocation(w, mainPath)}</bdi>
          </span>
        </div>
        {(left.comments > 0 || left.stale > 0 || dirty !== null) && (
          <span className="flex shrink-0 items-center gap-2 text-[11.5px] tabular-nums">
            {dirty !== null && (
              <span
                className={cn("flex items-center gap-0.5", dirty ? "text-git-add" : "text-muted-foreground")}
                title={dirty === "loading" ? "正在统计" : dirty ? `${dirty} 个文件有未提交的改动` : "没有未提交的改动"}
              >
                <FileDiff className="size-3" />
                {dirty === "loading" ? "…" : dirty || "干净"}
              </span>
            )}
            {left.comments > 0 && (
              <span className="flex items-center gap-0.5 text-signal" title={`${left.comments} 条评论还没发给 agent`}>
                <MessageSquare className="size-3" />
                {left.comments}
              </span>
            )}
            {left.stale > 0 && (
              <span className="flex items-center gap-0.5 text-caution" title={`${left.stale} 个文件审阅后又被修改`}>
                <History className="size-3" />
                {left.stale}
              </span>
            )}
          </span>
        )}
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(WIDGET, "h-7 shrink-0 gap-1 rounded-[7px] px-1.5")}
          aria-label={`打开工作区（共 ${count} 个）`}
          title={`切换或打开其他工作区（共 ${count} 个，⌃⌘W）`}
        >
          {others.length > 0 && (
            <span className="text-[11px] font-medium text-muted-foreground tabular-nums">+{others.length}</span>
          )}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[28rem] p-0">
        <Command>
          <CommandInput placeholder={`在 ${count} 个工作区中查找分支或目录`} />
          <CommandList className="max-h-[22rem]">
            <CommandEmpty>没有匹配的工作区</CommandEmpty>
            {opened.length > 0 && <CommandGroup heading="已打开">{opened.map(row)}</CommandGroup>}
            {others.length > 0 && <CommandGroup heading="其他工作区">{others.map(row)}</CommandGroup>}
          </CommandList>
        </Command>
        {count > 0 && (
          <div className="flex items-center border-t px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            {counting ? (
              <span>未提交的改动只在这次打开时统计，不随后续改动更新</span>
            ) : (
              <button
                type="button"
                onClick={countUncommitted}
                className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-chrome-hover hover:text-foreground"
                title="对每个工作区跑一次 git status；大仓库会慢一些"
              >
                <FileDiff className="size-3" />
                统计各工作区的未提交改动
              </button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

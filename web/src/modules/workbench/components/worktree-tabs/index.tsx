"use client";

import { GitBranch, History, Lock, MessageSquare, X } from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { WorktreeTabsProps } from "./types";
import { useService } from "./use-service";

/**
 * The project's open worktrees, one tab each. Showing a worktree opens its
 * tab; closing one forgets only the tab, not the worktree's page state.
 * A tab whose worktree turned out to be gone is struck through until
 * closed. Middle-click closes; the last tab cannot be closed (a gone one is
 * closed from its notice). Inactive tabs still surface local unsent comments
 * and stale-review counts at zero git cost.
 */
export function WorktreeTabs(props: WorktreeTabsProps) {
  const {
    tabs,
    worktree,
    changeCount,
    strip,
    select,
    editor,
    terminal,
    copyPath,
    copyBranch,
    revealFinder,
    closeTab,
    closeOthers,
  } = useService(props);
  const closable = tabs.length > 1;

  return (
    <div
      ref={strip.ref}
      role="tablist"
      aria-label="打开的工作区"
      onKeyDown={strip.onKeyDown}
      className={cn("flex min-w-0 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none]", strip.fadeClass)}
    >
      {tabs.map((w) => {
        const label = w.label;
        const isActive = w.path === worktree;
        const tip = w.gone
          ? `${w.path}（已删除）`
          : isActive && changeCount > 0
            ? `${w.path}（${changeCount} 个文件有未提交改动）`
            : w.path;
        return (
          <ContextMenu key={w.path}>
            <ContextMenuTrigger asChild>
              <div
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                title={tip}
                onClick={() => select(w.path)}
                onKeyDown={(e) => e.key === "Enter" && select(w.path)}
                onAuxClick={(e) => e.button === 1 && closable && closeTab(w.path)}
                className={cn(
                  "group relative flex h-7 max-w-60 shrink-0 cursor-default items-center gap-1.5 rounded-[7px] pl-2 text-[12.5px] text-muted-foreground transition-colors select-none hover:bg-chrome-hover hover:text-foreground",
                  closable ? "pr-1" : "pr-2",
                  isActive &&
                    "bg-surface-raised font-medium text-foreground shadow-[0_0_0_0.5px_var(--surface-raised-border),0_1px_2px_rgb(0_0_0/0.04)] hover:bg-surface-raised",
                )}
              >
                <GitBranch
                  className={cn("size-3.5 shrink-0", isActive ? "text-foreground/65" : "opacity-55")}
                  aria-hidden
                />
                <span className={cn("truncate", w.gone && "line-through decoration-muted-foreground/60")}>{label}</span>
                {w.main && (
                  <span
                    className="shrink-0 rounded bg-chrome-hover px-1 text-[10.5px] leading-4 font-normal text-muted-foreground"
                    title="主工作区"
                  >
                    主
                  </span>
                )}
                {w.locked && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="已锁定" />}
                {w.activity && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        role="status"
                        aria-label={w.activity.state === "editing" ? "有新改动（正在写入）" : "有新改动（已停止写入）"}
                        className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-signal tabular-nums"
                      >
                        <span
                          className={cn(
                            "size-1.5 rounded-full bg-signal",
                            w.activity.state === "editing" && "animate-pulse",
                          )}
                        />
                        {w.activity.files > 0 && w.activity.files}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {w.activity.state === "editing"
                        ? `agent 正在此工作区修改${w.activity.files > 0 ? `（已触及 ${w.activity.files} 个文件）` : ""}`
                        : `此工作区有新改动${w.activity.files > 0 ? `（${w.activity.files} 个文件）` : ""}，点击切换查看`}
                    </TooltipContent>
                  </Tooltip>
                )}
                {w.comments > 0 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-signal tabular-nums">
                        <MessageSquare className="size-3" />
                        {w.comments}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{w.comments} 条评论待发给 agent</TooltipContent>
                  </Tooltip>
                )}
                {w.stale > 0 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-caution tabular-nums">
                        <History className="size-3" />
                        {w.stale}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{w.stale} 个文件审阅后又被修改</TooltipContent>
                  </Tooltip>
                )}
                {closable && (
                  <button
                    type="button"
                    aria-label={`关闭 ${label}`}
                    title="关闭标签（不删除工作区）"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(w.path);
                    }}
                    className={cn(
                      "flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-chrome-active hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100",
                      isActive && "opacity-70 hover:opacity-100",
                    )}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-48">
              {w.branch && <ContextMenuItem onSelect={() => copyBranch(w.branch!)}>复制分支名</ContextMenuItem>}
              <ContextMenuItem onSelect={() => copyPath(w.path)}>复制工作区路径</ContextMenuItem>
              {!w.gone && <ContextMenuItem onSelect={() => revealFinder(w.path)}>在 Finder 中显示</ContextMenuItem>}
              {!w.gone && editor && (
                <ContextMenuItem onSelect={() => editor.open(w.path)}>{editor.label}</ContextMenuItem>
              )}
              {!w.gone && terminal && (
                <ContextMenuItem onSelect={() => terminal.open(w.path, ".")}>{terminal.label}</ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem disabled={!closable} onSelect={() => closeTab(w.path)}>
                关闭
              </ContextMenuItem>
              <ContextMenuItem disabled={!closable} onSelect={() => closeOthers(w.path)}>
                关闭其他
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
}

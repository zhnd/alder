"use client";

import { ChevronDown, X } from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { MARK } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Open files, VS Code style: single-row horizontal strip so many open files
 * never crowd the code area; the preview tab is italic and gets replaced by
 * the next file opened; double-click pins it; middle-click closes.
 */
export function EditorTabs(props: Props) {
  const {
    worktree,
    tabs,
    active,
    changed,
    dirty,
    onSelect,
    onPin,
    onClose,
    onCloseOthers,
    onCloseRight,
    onCloseUnchanged,
    onCloseAll,
  } = props;
  const {
    strip,
    names,
    dup,
    hasUnchanged,
    git,
    editor,
    remote,
    openRemote,
    showFileHistory,
    copyText,
    revealFinder,
    revealTree,
  } = useService(props);
  if (tabs.length === 0) return null;

  return (
    <div className="flex h-11 shrink-0 items-center border-b border-border/70">
      <div
        ref={strip.ref}
        role="tablist"
        aria-label="打开的文件"
        onKeyDown={strip.onKeyDown}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 py-1.5 [scrollbar-width:none]",
          strip.fadeClass,
        )}
      >
        {tabs.map(({ path, preview }, i) => {
          const name = names[i];
          const kind = changed.get(path);
          const isActive = path === active;
          const parent = path.split("/").slice(-2, -1)[0];
          const hasRight = i < tabs.length - 1;
          return (
            <ContextMenu key={path}>
              <ContextMenuTrigger asChild>
                <div
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  title={preview ? `${path}（预览，双击保持打开）` : path}
                  onClick={() => onSelect(path)}
                  onDoubleClick={() => onPin(path)}
                  onKeyDown={(e) => e.key === "Enter" && onSelect(path)}
                  onAuxClick={(e) => e.button === 1 && onClose(path)}
                  className={cn(
                    // inactive: just text; active: a soft fill, like the project tabs
                    "group relative flex h-7 max-w-64 shrink-0 cursor-default items-center gap-1.5 rounded-lg pr-1 pl-2.5 text-[13px] text-muted-foreground transition-colors select-none hover:bg-chrome-hover hover:text-foreground",
                    isActive && "bg-chrome-active text-foreground hover:bg-chrome-active",
                  )}
                >
                  <span className={cn("truncate", preview && "italic")}>{name}</span>
                  {dup(name) && parent && (
                    <span className="truncate text-[11.5px] text-muted-foreground">{parent}</span>
                  )}
                  {kind && (
                    <span className={cn("font-mono text-[11px] font-semibold", MARK[kind][1])} title="有改动">
                      {MARK[kind][0]}
                    </span>
                  )}
                  {dirty.has(path) && (
                    <span className="size-1.5 shrink-0 rounded-full bg-foreground/70" title="未保存" />
                  )}
                  <button
                    type="button"
                    aria-label={`关闭 ${name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose(path);
                    }}
                    className={cn(
                      "flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-chrome-active hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100",
                      isActive && "opacity-100",
                    )}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-48">
                {preview && <ContextMenuItem onSelect={() => onPin(path)}>保持打开</ContextMenuItem>}
                <ContextMenuItem onSelect={() => onClose(path)}>关闭</ContextMenuItem>
                {tabs.length > 1 && <ContextMenuItem onSelect={() => onCloseOthers(path)}>关闭其他</ContextMenuItem>}
                {hasRight && <ContextMenuItem onSelect={() => onCloseRight(path)}>关闭右侧标签</ContextMenuItem>}
                {hasUnchanged && changed.size > 0 && (
                  <ContextMenuItem onSelect={onCloseUnchanged}>关闭未改动标签</ContextMenuItem>
                )}
                <ContextMenuItem onSelect={onCloseAll}>全部关闭</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => copyText(path, "已复制相对路径")}>复制相对路径</ContextMenuItem>
                <ContextMenuItem onSelect={() => copyText(`${worktree}/${path}`, "已复制路径")}>
                  复制路径
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => revealTree(path)}>在文件树中定位</ContextMenuItem>
                {git && <ContextMenuItem onSelect={() => showFileHistory(path)}>查看文件历史</ContextMenuItem>}
                {remote && (
                  <>
                    <ContextMenuItem onSelect={() => openRemote(path)}>在 {remote.host} 上打开</ContextMenuItem>
                    <ContextMenuItem onSelect={() => copyText(remote.fileUrl(path), `已复制 ${remote.host} 链接`)}>
                      复制 {remote.host} 链接
                    </ContextMenuItem>
                  </>
                )}
                <ContextMenuItem onSelect={() => revealFinder(path)}>在 Finder 中显示</ContextMenuItem>
                {editor && (
                  <ContextMenuItem onSelect={() => editor.open(`${worktree}/${path}`)}>{editor.label}</ContextMenuItem>
                )}
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
      {tabs.length > 1 && (
        <div className="flex shrink-0 items-center border-l px-1.5">
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="已打开的标签"
                    className="flex h-6 items-center gap-0.5 rounded px-1.5 text-[11.5px] text-muted-foreground tabular-nums hover:bg-foreground/[0.06] hover:text-foreground"
                  >
                    <span>{tabs.length}</span>
                    <ChevronDown className="size-3" />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>已打开的标签</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
              {tabs.map(({ path, preview }, i) => {
                const name = names[i];
                const isActive = path === active;
                const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
                return (
                  <DropdownMenuItem
                    key={path}
                    onSelect={() => onSelect(path)}
                    className={cn("flex items-center gap-2", isActive && "font-semibold")}
                  >
                    <span className={cn("truncate", preview && "italic")}>{name}</span>
                    {dir && (
                      <span className="ml-auto truncate font-mono text-[11.5px] text-muted-foreground">{dir}</span>
                    )}
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onCloseAll}>全部关闭</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

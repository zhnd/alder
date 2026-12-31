"use client";

import { ArrowDown, ArrowUp, ChevronsDownUp, ChevronsUpDown } from "lucide-react";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneMessage } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { FileHit } from "../file-hit";
import { MatchHit } from "../match-hit";
import type { ResultsProps } from "./types";
import { useService } from "./use-service";

/** Hits grouped by file, as a virtual list: a search can return 5 000 matches. F4 / ⇧F4 steps through matches. */
export function Results({ snapshotKey, data, stale, hasFilters, onClearFilters, onOpen }: ResultsProps) {
  const {
    worktree,
    git,
    editor,
    revealTree,
    showFileHistory,
    copyText,
    revealFinder,
    searchInDir,
    rows,
    activeKey,
    activePosition,
    totalMatches,
    ownsF4,
    openMatch,
    stepMatch,
    onListKeyDown,
    toggle,
    allCollapsed,
    toggleAll,
    scroller,
    listRef,
    totalSize,
    items,
  } = useService(snapshotKey, data, onOpen);

  if (data.files.length === 0) {
    return (
      <div className="space-y-1">
        <PaneMessage>{hasFilters ? "当前筛选条件下没有结果" : "没有结果"}</PaneMessage>
        {hasFilters && (
          <Button variant="outline" size="sm" onClick={onClearFilters} className="ml-3 h-7 px-2 text-[12px]">
            清除筛选条件
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col transition-opacity", stale && "opacity-60")}>
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-1.5 text-[11.5px] text-muted-foreground">
        <span className="min-w-0 truncate tabular-nums">
          {data.files.length.toLocaleString()} 文件，{data.total_matches.toLocaleString()}
          {data.truncated ? "+" : ""} 行
        </span>
        <span className="ml-auto shrink-0 tabular-nums opacity-80">{data.elapsed_ms}ms</span>
        {totalMatches > 0 && (
          <span className="flex shrink-0 items-center gap-0.5">
            {activePosition !== null && (
              <span className="mr-0.5 text-[11px] tabular-nums">
                {activePosition}/{totalMatches}
              </span>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="上一处匹配"
                  onClick={() => stepMatch(-1)}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
                >
                  <ArrowUp className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{ownsF4 ? "上一处匹配 (⇧F4)" : "上一处匹配"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="下一处匹配"
                  onClick={() => stepMatch(1)}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
                >
                  <ArrowDown className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{ownsF4 ? "下一处匹配 (F4)" : "下一处匹配"}</TooltipContent>
            </Tooltip>
          </span>
        )}
        {data.files.length > 1 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={allCollapsed ? "全部展开" : "全部折叠"}
                onClick={toggleAll}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
              >
                {allCollapsed ? <ChevronsUpDown className="size-3.5" /> : <ChevronsDownUp className="size-3.5" />}
              </button>
            </TooltipTrigger>
            <TooltipContent>{allCollapsed ? "展开全部文件" : "折叠全部文件"}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {data.truncated && (
        <div
          className="mx-2.5 mb-1.5 rounded-md bg-chrome-active/70 px-2 py-1 text-[11px] text-muted-foreground"
          title="命中数达到上限，可缩小目录或路径过滤范围以查看完整结果"
        >
          结果过多，仅显示前一部分（可加路径过滤缩小范围）
        </div>
      )}
      <ListContextMenu
        items={(menuKey) => {
          const sep = menuKey.indexOf("\0");
          const filePath = sep >= 0 ? menuKey.slice(0, sep) : menuKey;
          const clickedLine = sep >= 0 ? Number(menuKey.slice(sep + 1)) : null;
          const hit = data.files.find((f) => f.path === filePath);
          const matchObj = clickedLine ? hit?.matches.find((m) => m.line === clickedLine) : undefined;
          const targetLine = clickedLine ?? hit?.matches[0]?.line ?? 1;
          const abs = `${worktree}/${filePath}`;
          const hasDir = filePath.includes("/");
          return (
            <>
              <ContextMenuItem onSelect={() => openMatch(filePath, targetLine)}>
                {clickedLine ? `打开第 ${clickedLine} 行` : "打开文件"}
              </ContextMenuItem>
              {matchObj && (
                <>
                  <ContextMenuItem onSelect={() => copyText(matchObj.text.trim(), "已复制该行内容")}>
                    复制该行内容
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => copyText(`${filePath}:${clickedLine}`, "已复制路径与行号")}>
                    复制路径与行号
                  </ContextMenuItem>
                </>
              )}
              {hasDir && (
                <ContextMenuItem onSelect={() => searchInDir(filePath)}>
                  仅在 {filePath.slice(0, filePath.lastIndexOf("/"))} 中搜索
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => copyText(filePath, "已复制相对路径")}>复制相对路径</ContextMenuItem>
              <ContextMenuItem onSelect={() => copyText(abs, "已复制路径")}>复制路径</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => revealTree(filePath)}>在文件树中定位</ContextMenuItem>
              {git && <ContextMenuItem onSelect={() => showFileHistory(filePath)}>查看文件历史</ContextMenuItem>}
              <ContextMenuItem onSelect={() => revealFinder(filePath)}>在 Finder 中显示</ContextMenuItem>
              {editor && (
                <ContextMenuItem onSelect={() => editor.open(abs, targetLine)}>{editor.label}</ContextMenuItem>
              )}
            </>
          );
        }}
      >
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          <div
            ref={listRef}
            role="listbox"
            tabIndex={0}
            aria-label="搜索结果列表"
            onKeyDown={onListKeyDown}
            className="relative focus:outline-none"
            style={{ height: totalSize }}
          >
            {items.map((v) => {
              const row = rows[v.index];
              return (
                <div key={v.key} className="absolute inset-x-0" style={{ top: v.start, height: v.size }}>
                  {row.kind === "file" ? (
                    <FileHit file={row.file} open={row.open} onToggle={toggle} />
                  ) : (
                    <MatchHit path={row.path} match={row.match} active={row.key === activeKey} onOpen={openMatch} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </ListContextMenu>
    </div>
  );
}

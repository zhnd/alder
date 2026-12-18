"use client";

import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneMessage } from "@/components/pane";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { FileHit } from "../file-hit";
import { MatchHit } from "../match-hit";
import type { ResultsProps } from "./types";
import { useService } from "./use-service";

/** Hits grouped by file, as a virtual list: a search can return 5 000 matches. F4 / ⇧F4 steps through matches. */
export function Results({ data, stale, onOpen }: ResultsProps) {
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
    openMatch,
    toggle,
    allCollapsed,
    toggleAll,
    scroller,
    totalSize,
    items,
  } = useService(data, onOpen);

  if (data.files.length === 0) return <PaneMessage>没有结果</PaneMessage>;

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col transition-opacity", stale && "opacity-60")}>
      <div className="flex shrink-0 items-center gap-2 px-3.5 pb-1.5 text-[11.5px] text-muted-foreground">
        <span className="truncate">
          {data.files.length.toLocaleString()} 个文件，{data.total_matches.toLocaleString()} 处匹配
          {data.truncated && "（结果过多，只显示前一部分）"}
        </span>
        <span className="ml-auto shrink-0 tabular-nums">{data.elapsed_ms} ms</span>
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
      <ListContextMenu
        items={(filePath) => {
          const hit = data.files.find((f) => f.path === filePath);
          const firstLine = hit?.matches[0]?.line ?? 1;
          const abs = `${worktree}/${filePath}`;
          return (
            <>
              <ContextMenuItem onSelect={() => openMatch(filePath, firstLine)}>打开文件</ContextMenuItem>
              <ContextMenuItem onSelect={() => searchInDir(filePath)}>仅在此目录中搜索</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => copyText(filePath, "已复制相对路径")}>复制相对路径</ContextMenuItem>
              <ContextMenuItem onSelect={() => copyText(abs, "已复制路径")}>复制路径</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => revealTree(filePath)}>在文件树中定位</ContextMenuItem>
              {git && <ContextMenuItem onSelect={() => showFileHistory(filePath)}>查看文件历史</ContextMenuItem>}
              <ContextMenuItem onSelect={() => revealFinder(filePath)}>在 Finder 中显示</ContextMenuItem>
              {editor && <ContextMenuItem onSelect={() => editor.open(abs)}>{editor.label}</ContextMenuItem>}
            </>
          );
        }}
      >
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          <ul className="relative" style={{ height: totalSize }}>
            {items.map((v) => {
              const row = rows[v.index];
              return (
                <li key={v.key} className="absolute inset-x-0" style={{ top: v.start, height: v.size }}>
                  {row.kind === "file" ? (
                    <FileHit file={row.file} open={row.open} onToggle={toggle} />
                  ) : (
                    <MatchHit path={row.path} match={row.match} active={row.key === activeKey} onOpen={openMatch} />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </ListContextMenu>
    </div>
  );
}

"use client";

import { ChevronsDownUp, Crosshair, FilePlus, FolderPlus, Link2 } from "lucide-react";

import { PaneHeader, PaneMessage } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { TreeView } from "../tree-view";
import { useService } from "./use-service";

/** The files view's side bar: the worktree's file tree. */
export function FileTreePane() {
  const {
    worktree,
    selected,
    reveal,
    paths,
    changes,
    actions,
    fileCount,
    collapse,
    collapseAll,
    locateActive,
    autoReveal,
    toggleAutoReveal,
    create,
    newEntry,
  } = useService();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="文件">
        {fileCount !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">{fileCount.toLocaleString()}</span>
        )}
        {[
          { kind: "file" as const, label: "新建文件", Icon: FilePlus },
          { kind: "dir" as const, label: "新建文件夹", Icon: FolderPlus },
        ].map(({ kind, label, Icon }) => (
          <Tooltip key={kind}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-muted-foreground"
                aria-label={label}
                disabled={!paths.data}
                onClick={() => newEntry(kind)}
              >
                <Icon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground"
              aria-label="定位当前打开的文件"
              disabled={!selected}
              onClick={locateActive}
            >
              <Crosshair className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>定位当前打开的文件</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={autoReveal ? "关闭自动跟随打开的文件" : "开启自动跟随打开的文件"}
              aria-pressed={autoReveal}
              onClick={toggleAutoReveal}
              className={cn("size-6 text-muted-foreground", autoReveal && "bg-chrome-active text-foreground")}
            >
              <Link2 className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {autoReveal ? "自动跟随当前打开的文件（点击关闭）" : "已关闭自动跟随当前文件（点击开启）"}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground"
              aria-label="折叠全部"
              onClick={collapseAll}
            >
              <ChevronsDownUp className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>折叠全部</TooltipContent>
        </Tooltip>
      </PaneHeader>
      {paths.error ? (
        <PaneMessage tone="error">读取文件列表失败：{paths.error.message}</PaneMessage>
      ) : !paths.data ? (
        <div className="space-y-2 px-3.5 py-2">
          {[60, 45, 70, 52, 38].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed placeholder list
            <Skeleton key={i} className="h-3" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : (
        <>
          {paths.data.truncated && (
            <PaneMessage>文件过多，只显示前 {paths.data.paths.length.toLocaleString()} 个</PaneMessage>
          )}
          {/* keyed by worktree: the tree model is created once per mount */}
          <TreeView
            key={worktree}
            worktree={worktree}
            list={paths.data}
            changes={changes}
            selected={selected}
            reveal={reveal}
            collapse={collapse}
            create={create}
            actions={actions}
          />
        </>
      )}
    </div>
  );
}

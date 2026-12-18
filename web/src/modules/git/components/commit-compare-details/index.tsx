"use client";

import { GitCompareArrows, X } from "lucide-react";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { Button } from "@/components/ui/button";

import { ChangedFiles } from "../changed-files";
import { FileViewToggle } from "../file-view-toggle";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Right-hand panel when two commits are multi-selected in the commit graph:
 * shows the direct tree diff between the older (`base`) and newer (`target`)
 * commit, with one-click file diff or jump to full CompareView.
 */
export function CommitCompareDetails(props: Props) {
  const { base, target, openPath, onClear, onOpenInCompare, onOpenFile } = props;
  const { q, view, setView, add, del } = useService(props);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/70 px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold">
            <GitCompareArrows className="size-4 shrink-0 text-signal" />
            <span className="truncate">对比两个提交</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="取消多选对比"
            className="size-6.5 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={onClear}
          >
            <X className="size-3.5" />
          </Button>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[12.5px] text-muted-foreground">
          <span className="rounded bg-chrome-hover px-1.5 py-0.5 text-foreground">{base.slice(0, 7)}</span>
          <span aria-hidden>→</span>
          <span className="rounded bg-chrome-hover px-1.5 py-0.5 text-foreground">{target.slice(0, 7)}</span>
          <span className="ml-auto font-sans text-[11.5px]">直接对比</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            className="h-7 gap-1.5 rounded-lg bg-chrome-hover text-[13px] font-normal shadow-none hover:bg-chrome-active"
            onClick={onOpenInCompare}
          >
            <GitCompareArrows className="size-3.5" />
            在对比视图中打开
          </Button>
        </div>
      </div>

      {q.error ? (
        <p className="p-4 text-sm text-destructive">{q.error.message}</p>
      ) : !q.data ? (
        <PaneSkeleton rows={6} className="p-4" />
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-2 px-4 pt-3.5 pb-1.5 text-[13px] font-semibold text-muted-foreground">
            <span>{q.data.files.length} 个文件</span>
            <span className="font-mono text-[12.5px] font-normal">
              <span className="text-git-add">+{add}</span> <span className="text-git-del">−{del}</span>
            </span>
            <span className="ml-auto">
              <FileViewToggle view={view} onChange={setView} />
            </span>
          </div>
          {q.data.files.length === 0 ? (
            <PaneMessage>两个提交的文件树完全一致</PaneMessage>
          ) : (
            <ChangedFiles
              className="px-1.5 pb-3"
              files={q.data.files}
              view={view}
              selectedPath={openPath}
              onOpen={(f) => onOpenFile(f.path)}
            />
          )}
        </>
      )}
    </div>
  );
}

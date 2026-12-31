"use client";

import { ArrowLeft, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { CommitFileDiff } from "../commit-file-diff";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Main-area detail view paired with `GitPane`'s File History tab (Tower / Fork
 * master-detail style): displays the selected commit's diff for the file inline
 * so clicking through the timeline never covers the list with a modal.
 */
export function FileHistoryView(props: Props) {
  const { worktree } = props;
  const { entries, loaded, error, range, selected, onSelectCommit, backToGraph } = useService(props);

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-destructive">
        <span>读取历史失败：{error.message}</span>
        <Button variant="outline" size="sm" onClick={backToGraph} className="gap-1.5 text-foreground">
          <ArrowLeft className="size-3.5" />
          返回提交图
        </Button>
      </div>
    );
  }

  if (!loaded) {
    return (
      <div className="flex flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/70 px-3">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-56" />
        </div>
        <div className="space-y-3 p-6">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }

  if (!selected) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-sm text-muted-foreground">
        <History className="size-5 opacity-50" />
        <p>{range ? "这几行还没有提交记录" : "这个文件还没有提交记录"}</p>
        <Button variant="outline" size="sm" onClick={backToGraph} className="mt-1 gap-1.5">
          <ArrowLeft className="size-3.5" />
          返回提交图
        </Button>
      </div>
    );
  }

  return (
    <CommitFileDiff
      worktree={worktree}
      sha={selected.entry.sha}
      path={selected.entry.path}
      inline
      inlineEntries={entries}
      onSelectCommit={onSelectCommit}
    />
  );
}

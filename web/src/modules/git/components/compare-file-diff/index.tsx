"use client";

import { Check, ChevronLeft, ChevronRight, GitCompareArrows, MessageSquarePlus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CommentThread } from "@/modules/changes/components/comment-thread";
import { CommentsPanel } from "@/modules/changes/components/comments-panel";
import { FileCommentsBanner } from "@/modules/changes/components/file-comments-banner";
import { DiffViewer } from "@/modules/files/components/diff-viewer";

import { StripButton } from "../strip-button";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * One file of "this branch (+ worktree) vs base since the fork point", side by
 * side. Old side: the merge-base blob. New side: HEAD's blob, or the working
 * tree file when uncommitted changes are included. Supports marking reviewed (R)
 * and adding agent review comments directly on the new side.
 */
export function CompareFileDiff(props: Props) {
  const { worktree, base, target, path } = props;
  const {
    onOpenCommit,
    onClose,
    canReview,
    withUncommitted,
    comparison,
    files,
    index,
    file,
    source,
    step,
    isReviewed,
    toggleReviewed,
    comments,
    onAddFileComment,
  } = useService(props);

  const targetLabel = target
    ? /^[0-9a-f]{7,40}$/i.test(target)
      ? target.slice(0, 7)
      : target
    : withUncommitted
      ? "工作区"
      : "HEAD";

  const banner = (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 bg-muted/60 px-3 text-[13px]">
      <GitCompareArrows className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-mono">{/^[0-9a-f]{7,40}$/i.test(base) ? base.slice(0, 7) : base}</span>
      <span className="shrink-0 text-muted-foreground">→</span>
      <span className={cn("shrink-0", target && "font-mono")}>{targetLabel}</span>
      {comparison.data &&
        (comparison.data.mode === "direct" || !comparison.data.merge_base ? (
          <span className="min-w-0 truncate text-muted-foreground">直接对比两棵树</span>
        ) : (
          <span className="min-w-0 truncate text-muted-foreground">
            从分叉点{" "}
            <button
              type="button"
              className="font-mono text-signal hover:underline"
              onClick={() => onOpenCommit(comparison.data!.merge_base)}
            >
              {comparison.data.merge_base.slice(0, 7)}
            </button>{" "}
            算起
          </span>
        ))}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <StripButton label="关闭对比" onClick={onClose}>
          <X className="size-3.5" />
        </StripButton>
      </div>
    </div>
  );

  const leading = files.length > 1 && index >= 0 && (
    <div className="flex shrink-0 items-center gap-0.5 text-[12.5px] text-muted-foreground">
      <StripButton label="上一个文件" onClick={() => step(-1)} disabled={index === 0}>
        <ChevronLeft className="size-3.5" />
      </StripButton>
      <span className="px-1 tabular-nums">
        <span className="text-foreground">{index + 1}</span> / {files.length}
      </span>
      <StripButton label="下一个文件" onClick={() => step(1)} disabled={index === files.length - 1}>
        <ChevronRight className="size-3.5" />
      </StripButton>
    </div>
  );

  const actions = canReview ? (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={isReviewed}
            className={cn(
              "h-6.5 gap-1 rounded-lg px-2 text-[12.5px] text-muted-foreground hover:text-foreground",
              isReviewed && "bg-git-add/12 font-medium text-git-add hover:bg-git-add/18 hover:text-git-add",
            )}
            onClick={toggleReviewed}
          >
            <Check className="size-3.5" />
            {isReviewed ? "已审阅" : "标为已阅"}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{isReviewed ? "取消已审阅标记" : "标记为已审阅并跳到下一个未阅文件"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="添加文件整体意见"
            className="size-6.5 text-muted-foreground hover:text-foreground"
            onClick={onAddFileComment}
          >
            <MessageSquarePlus className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>添加文件整体意见</TooltipContent>
      </Tooltip>
      <CommentsPanel variant="header" />
    </>
  ) : undefined;

  return (
    <DiffViewer
      worktree={worktree}
      path={path}
      oldPath={file?.old_path ?? null}
      source={source}
      banner={
        <>
          {banner}
          {canReview && <FileCommentsBanner worktree={worktree} path={path} />}
        </>
      }
      leading={leading || undefined}
      actions={actions}
      comments={
        comments
          ? {
              ...comments,
              render: (annotation, fileDiff) => (
                <CommentThread
                  worktree={worktree}
                  path={path}
                  side={annotation.side}
                  line={annotation.lineNumber}
                  fileDiff={fileDiff}
                />
              ),
            }
          : undefined
      }
      dialog
    />
  );
}

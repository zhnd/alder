"use client";

import {
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FileStack,
  GitCommitHorizontal,
  MessageSquarePlus,
  X,
} from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CommentThread } from "@/modules/changes/components/comment-thread";
import { CommentsPanel } from "@/modules/changes/components/comments-panel";
import { FileCommentsBanner } from "@/modules/changes/components/file-comments-banner";
import { DiffViewer } from "@/modules/files/components/diff-viewer";

import { StripButton } from "../strip-button";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * A single file as changed by a commit, side by side against the commit's
 * first parent, with full contents (so context expands and F7 works). This is
 * what clicking a file under a commit in the graph or in File History opens.
 */
export function CommitFileDiff(props: Props) {
  const { worktree, sha, path } = props;
  const {
    onOpenCommit,
    onOpenRevision,
    onClose,
    detail,
    files,
    index,
    file,
    source,
    step,
    comments,
    onAddFileComment,
  } = useService(props);

  const banner = (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 bg-muted/60 px-3 text-[13px]">
      <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        type="button"
        onClick={() => onOpenCommit(sha)}
        className="shrink-0 font-mono text-signal hover:underline"
        title="查看整个提交"
      >
        {sha.slice(0, 7)}
      </button>
      {detail.data && (
        <>
          <span className="min-w-0 truncate">{detail.data.subject}</span>
          <span className="shrink-0 text-muted-foreground">{detail.data.author}</span>
          <TimeLabel sec={detail.data.time} className="shrink-0 text-muted-foreground" />
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {file && file.status !== "D" && (
          <StripButton label="查看这个版本的完整文件" onClick={() => onOpenRevision(sha, path)}>
            <FileCode2 className="size-3.5" />
          </StripButton>
        )}
        <StripButton label="查看整个提交" onClick={() => onOpenCommit(sha)}>
          <FileStack className="size-3.5" />
        </StripButton>
        <StripButton label="关闭" onClick={onClose}>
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

  const actions = (
    <>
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
  );

  return (
    <DiffViewer
      worktree={worktree}
      path={path}
      oldPath={file?.old_path ?? null}
      source={source}
      banner={
        <>
          {banner}
          <FileCommentsBanner worktree={worktree} path={path} />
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

"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileCode2,
  FileStack,
  GitCommitHorizontal,
  History,
  MessageSquarePlus,
  PanelLeft,
  X,
} from "lucide-react";

import { Segmented } from "@/components/segmented";
import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CommentThread } from "@/modules/changes/components/comment-thread";
import { CommentsPanel } from "@/modules/changes/components/comments-panel";
import { FileCommentsBanner } from "@/modules/changes/components/file-comments-banner";
import { DiffViewer } from "@/modules/files/components/diff-viewer";

import { FileHistory } from "../file-history";
import { StripButton } from "../strip-button";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * A single file as changed by a commit, paired with a collapsible file-history
 * timeline on the left (Tower / JetBrains style) when shown in the dialog, or
 * rendered inline as the right detail pane of `/git`'s File History tab.
 */
export function CommitFileDiff(props: Props) {
  const { worktree, sha, path, inline } = props;
  const {
    onOpenCommit,
    onOpenRevision,
    onClose,
    detail,
    files,
    index,
    file,
    source,
    stepFile,
    stepHistory,
    historyStep,
    historyPath,
    focusLine,
    historyScope,
    onHistoryScopeChange,
    historyRange,
    historyCount,
    onSelectHistory,
    layout,
    historyPanel,
    historyCollapsed,
    setHistoryCollapsed,
    toggleHistory,
    comments,
    onAddFileComment,
  } = useService(props);

  const topBar = (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1.5 border-b border-border/70 px-3 text-[13px]",
        inline ? "h-11" : "h-10",
      )}
    >
      {!inline && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={historyCollapsed ? "显示文件历史" : "隐藏文件历史"}
              aria-pressed={!historyCollapsed}
              onClick={toggleHistory}
              className={cn("size-6 text-muted-foreground", !historyCollapsed && "bg-chrome-active text-foreground")}
            >
              <PanelLeft className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{historyCollapsed ? "显示文件历史" : "隐藏文件历史"}</TooltipContent>
        </Tooltip>
      )}
      <GitCommitHorizontal className="ml-0.5 size-3.5 shrink-0 text-muted-foreground" />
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
          <span className="hidden shrink-0 text-muted-foreground md:inline">{detail.data.author}</span>
          <TimeLabel sec={detail.data.time} className="hidden shrink-0 text-muted-foreground sm:inline" />
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {historyStep.total > 1 && historyStep.index >= 0 && (
          <div className="mr-1 flex shrink-0 items-center gap-0.5 text-[12px] text-muted-foreground">
            <StripButton label="更新一次修改（⌥↑）" onClick={() => stepHistory(-1)} disabled={!historyStep.newer}>
              <ChevronUp className="size-3.5" />
            </StripButton>
            <span className="px-0.5 tabular-nums">
              <span className="text-foreground">{historyStep.index + 1}</span> / {historyStep.total}
            </span>
            <StripButton label="更早一次修改（⌥↓）" onClick={() => stepHistory(1)} disabled={!historyStep.older}>
              <ChevronDown className="size-3.5" />
            </StripButton>
          </div>
        )}
        {file && file.status !== "D" && (
          <StripButton label="查看这个版本的完整文件" onClick={() => onOpenRevision(sha, path)}>
            <FileCode2 className="size-3.5" />
          </StripButton>
        )}
        <StripButton label="查看整个提交" onClick={() => onOpenCommit(sha)}>
          <FileStack className="size-3.5" />
        </StripButton>
        {!inline && (
          <StripButton label="关闭" onClick={onClose}>
            <X className="size-3.5" />
          </StripButton>
        )}
      </div>
    </div>
  );

  const leading =
    !inline && files.length > 1 && index >= 0 ? (
      <div className="flex shrink-0 items-center gap-0.5 text-[12.5px] text-muted-foreground">
        <StripButton label="本次提交的上一个文件（[）" onClick={() => stepFile(-1)} disabled={index === 0}>
          <ChevronLeft className="size-3.5" />
        </StripButton>
        <span className="px-1 tabular-nums">
          <span className="text-foreground">{index + 1}</span> / {files.length}
        </span>
        <StripButton
          label="本次提交的下一个文件（]）"
          onClick={() => stepFile(1)}
          disabled={index === files.length - 1}
        >
          <ChevronRight className="size-3.5" />
        </StripButton>
      </div>
    ) : undefined;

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

  const diffPane = (
    <DiffViewer
      worktree={worktree}
      path={path}
      oldPath={file?.old_path ?? null}
      source={source}
      banner={<FileCommentsBanner worktree={worktree} path={path} />}
      leading={leading}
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
      dialog={!inline}
    />
  );

  if (inline) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col">
        {topBar}
        {diffPane}
      </div>
    );
  }

  return (
    <>
      {topBar}
      <ResizablePanelGroup className="min-h-0 flex-1" {...layout}>
        <ResizablePanel
          id="file-history-list"
          panelRef={historyPanel}
          collapsible
          collapsedSize="0px"
          defaultSize="280px"
          minSize="200px"
          maxSize="42%"
          groupResizeBehavior="preserve-pixel-size"
          onResize={(size) => setHistoryCollapsed(size.inPixels === 0)}
        >
          <aside className="flex h-full flex-col bg-chrome" aria-label="文件历史">
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 px-3 text-[12.5px] font-semibold text-muted-foreground">
              <History className="size-3.5 shrink-0" />
              <span className="truncate">文件历史</span>
              {historyCount !== null && (
                <span className="ml-auto shrink-0 text-[11.5px] font-normal tabular-nums">{historyCount} 个提交</span>
              )}
            </div>
            {focusLine !== null && (
              <div className="flex shrink-0 items-center px-2.5 pt-2 pb-1.5">
                <Segmented
                  label="历史范围"
                  size="sm"
                  value={historyScope}
                  options={[
                    { value: "file", label: "整个文件" },
                    { value: "line", label: `第 ${focusLine} 行` },
                  ]}
                  onChange={onHistoryScopeChange}
                />
              </div>
            )}
            <div className={cn("flex min-h-0 flex-1 flex-col", focusLine === null && "pt-1.5")}>
              <FileHistory
                hideHeader
                worktree={worktree}
                path={historyPath}
                range={historyRange}
                selected={sha}
                onOpen={onSelectHistory}
                onOpenRevision={onOpenRevision}
              />
            </div>
          </aside>
        </ResizablePanel>
        <ResizableHandle className="bg-border" />
        <ResizablePanel id="file-history-diff" minSize="360px">
          <div className="flex h-full min-h-0 flex-col">{diffPane}</div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </>
  );
}

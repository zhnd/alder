"use client";

import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Flag,
  FoldVertical,
  GitCompareArrows,
  History,
  MessageSquarePlus,
  MessageSquareWarning,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { relTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DiffViewer } from "@/modules/files/components/diff-viewer";
import { Loading } from "@/modules/files/components/viewer-states";

import { commentStatus } from "../../comments-store";
import { CommentCard } from "../comment-card";
import { CommentThread } from "../comment-thread";
import { CommentsPanel } from "../comments-panel";
import { FileCommentsBanner } from "../file-comments-banner";
import { useService } from "./use-service";

/**
 * The Changes view's main area: one changed file's diff at a time, stepped
 * through like a review (⌥↓ / ⌥↑ or ] / [); n / p step through the diff's
 * change blocks, as do the stepper in its header and F7 / ⇧F7. A file changed
 * since it was reviewed shows only what changed since (V for the whole change);
 * lock files and generated code start folded. A file with staged and unstaged
 * changes shows, as VS Code does, only the part of the group it was opened from.
 */
export function ChangeReview() {
  const {
    worktree,
    changes,
    checkpointId,
    checkpoint,
    exitCheckpoint,
    totalCount,
    clearFilters,
    index,
    current,
    group,
    part,
    count,
    isReviewed,
    isStale,
    reviewedAt,
    sinceReview,
    source,
    setWholeChange,
    fold,
    unfold,
    toggleReviewed,
    go,
    onOpenFile,
    onAddFileComment,
    comments,
    outdated,
    showTip,
    dismissTip,
  } = useService();

  if (!changes) return <Loading />;
  if (!current)
    return totalCount > 0 ? (
      <Empty className="border-0">
        <EmptyHeader className="gap-2">
          <EmptyTitle className="text-[16px] font-semibold tracking-tight">当前筛选条件下没有改动文件</EmptyTitle>
          <EmptyDescription className="text-[13.5px]">共有 {totalCount} 个改动文件</EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" size="sm" onClick={clearFilters}>
          显示全部改动
        </Button>
      </Empty>
    ) : checkpointId && checkpoint ? (
      <Empty className="border-0">
        <EmptyHeader className="gap-2">
          <Flag className="size-8 stroke-[1.2] text-signal/60" aria-hidden />
          <EmptyTitle className="text-[16px] font-semibold tracking-tight">
            自「{checkpoint.label}」以来没有新改动
          </EmptyTitle>
          <EmptyDescription className="text-[13.5px]">
            agent 继续修改文件后，这一轮的改动会实时出现在这里
          </EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" size="sm" onClick={exitCheckpoint}>
          回到相对 HEAD
        </Button>
      </Empty>
    ) : (
      <Empty className="border-0">
        <EmptyHeader className="gap-3">
          <CheckCircle2 className="size-11 stroke-[1.1] text-muted-foreground/45" aria-hidden />
          <EmptyTitle className="mt-2 text-[18px] font-semibold tracking-tight">工作区是干净的</EmptyTitle>
          <EmptyDescription className="text-[13.5px]">agent 修改文件后，改动会实时出现在这里</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  const leading = (
    <div className="flex shrink-0 items-center gap-0.5 text-[12.5px] text-muted-foreground">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="上一个改动文件"
            onClick={() => go(-1)}
            disabled={count < 2}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-2">
          上一个改动文件
          <KbdGroup>
            <Kbd>[</Kbd>
            <Kbd>⌥↑</Kbd>
          </KbdGroup>
        </TooltipContent>
      </Tooltip>
      <span className="px-1 tabular-nums">
        <span className="text-foreground">{index >= 0 ? index + 1 : "–"}</span> / {count}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="下一个改动文件"
            onClick={() => go(1)}
            disabled={count < 2}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-2">
          下一个改动文件
          <KbdGroup>
            <Kbd>]</Kbd>
            <Kbd>⌥↓</Kbd>
          </KbdGroup>
        </TooltipContent>
      </Tooltip>
    </div>
  );

  const actions = (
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
        <TooltipContent className="flex items-center gap-2">
          {isReviewed ? "取消已审阅标记" : "标记为已审阅并跳到下一个未阅文件"}
          <Kbd>R</Kbd>
        </TooltipContent>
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
      {current.kind !== "deleted" && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="打开源文件"
              className="size-6.5 text-muted-foreground hover:text-foreground"
              onClick={() => onOpenFile(current.path)}
            >
              <FileText className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>在文件视图中打开源文件（定位到当前改动行）</TooltipContent>
        </Tooltip>
      )}
    </>
  );

  const addressedOutdated = outdated.filter((c) => commentStatus(c) === "sent").length;
  const staleOutdated = outdated.length - addressedOutdated;
  const outdatedList = outdated.length > 0 && (
    <details className="group shrink-0 border-b border-border/70 px-4 py-1 text-[12.5px] text-muted-foreground" open>
      <summary className="flex h-6 cursor-pointer list-none items-center gap-2 select-none hover:text-foreground">
        {staleOutdated === 0 ? (
          <>
            <CheckCircle2 className="size-3.5 shrink-0 text-git-add" />
            {addressedOutdated} 条待验评论对应的代码已改动，可能已处理 — 请核验后确认解决
          </>
        ) : addressedOutdated > 0 ? (
          <>
            <MessageSquareWarning className="size-3.5 shrink-0 text-caution" />
            {addressedOutdated} 条可能已处理，{staleOutdated} 条待发评论对应的代码已过时
          </>
        ) : (
          <>
            <MessageSquareWarning className="size-3.5 shrink-0 text-caution" />
            {outdated.length} 条评论已过时：评论的代码被 agent 改掉了，找不到原样
          </>
        )}
      </summary>
      <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pt-1 pb-2">
        {outdated.map((c) => (
          <CommentCard key={c.id} worktree={worktree} comment={c} outdated />
        ))}
      </div>
    </details>
  );

  const staleBanner = isStale && (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 px-4 text-[12.5px] text-muted-foreground">
      <History className="size-3.5 shrink-0 text-caution" />
      <span className="truncate">
        {reviewedAt === null
          ? "审阅后 agent 又改过这个文件"
          : sinceReview
            ? `只显示审阅（${relTime(reviewedAt / 1000)}）之后 agent 的修改`
            : `审阅（${relTime(reviewedAt / 1000)}）后 agent 又改过这个文件`}
      </span>
      {reviewedAt !== null && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => setWholeChange(sinceReview)}
              className="shrink-0 rounded px-1.5 py-0.5 text-signal hover:bg-chrome-hover"
            >
              {sinceReview ? (part ? "查看全部未暂存的改动" : "查看相对 HEAD 的全部改动") : "只看审阅后的修改"}
            </button>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            切换
            <Kbd>V</Kbd>
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );

  const checkpointBanner = checkpointId && checkpoint && (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/70 bg-signal-soft/45 px-4 text-[12.5px] text-muted-foreground">
      <Flag className="size-3.5 shrink-0 text-signal" />
      <span className="truncate">
        正查看自检查点 <strong className="font-medium text-foreground">「{checkpoint.label}」</strong>（
        {relTime(Math.floor(checkpoint.created_at / 1000))}）以来的改动
      </span>
      <button
        type="button"
        onClick={exitCheckpoint}
        className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-signal hover:bg-chrome-hover"
      >
        回到相对 HEAD
      </button>
    </div>
  );

  const partBanner = !checkpointId && part && !sinceReview && (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/70 px-4 text-[12.5px] text-muted-foreground">
      <GitCompareArrows className="size-3.5 shrink-0" />
      <span className="truncate">
        {part === "staged"
          ? "暂存的改动：暂存区相对 HEAD（这个文件还有未暂存的改动）"
          : "未暂存的改动：工作区相对暂存区（这个文件还有暂存的改动）"}
      </span>
    </div>
  );

  const reviewTip = showTip && !fold && (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/70 bg-chrome-hover/50 px-4 text-[12px] text-muted-foreground">
      <MessageSquarePlus className="size-3.5 shrink-0 text-signal" />
      <span className="truncate">
        悬停行号点击 <strong className="font-medium text-foreground">+</strong>（可拖拽多行）写给 agent 的评论 ·{" "}
        <Kbd>R</Kbd> 标为已阅 · <Kbd>N</Kbd> / <Kbd>P</Kbd> 跳改动 · <Kbd>M</Kbd> 切布局
      </span>
      <button
        type="button"
        aria-label="关闭提示"
        onClick={dismissTip}
        className="ml-auto flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
      >
        <X className="size-3" />
      </button>
    </div>
  );

  const placeholder = fold && (
    <Empty className="border-0">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FoldVertical />
        </EmptyMedia>
        <EmptyTitle className="text-sm">{fold}，diff 默认折叠</EmptyTitle>
        <EmptyDescription className="text-xs">通常由工具生成，很少需要逐行阅读</EmptyDescription>
      </EmptyHeader>
      <Button variant="outline" size="sm" className="h-7 text-[12.5px]" onClick={unfold}>
        显示 diff
      </Button>
    </Empty>
  );

  return (
    <DiffViewer
      key={`${worktree}:${group}:${current.path}:${checkpointId ? `cp:${checkpointId}` : sinceReview ? "since-review" : "review"}`}
      worktree={worktree}
      path={current.path}
      oldPath={checkpointId || sinceReview || part === "unstaged" ? null : current.old_path}
      source={source}
      editable={part !== "staged" && current.kind !== "deleted"}
      primary
      reviewMode
      banner={
        <>
          {checkpointBanner}
          {partBanner}
          {!checkpointId && staleBanner}
          <FileCommentsBanner worktree={worktree} path={current.path} />
          {outdatedList}
          {reviewTip}
        </>
      }
      placeholder={placeholder || undefined}
      leading={leading}
      actions={actions}
      comments={{
        ...comments,
        render: (annotation, fileDiff) => (
          <CommentThread
            worktree={worktree}
            path={current.path}
            side={annotation.side}
            line={annotation.lineNumber}
            fileDiff={fileDiff}
          />
        ),
      }}
    />
  );
}

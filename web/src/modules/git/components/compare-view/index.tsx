"use client";

import { ArrowLeftRight, Check, History, MessageSquare, PanelRight, X } from "lucide-react";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VirtualList } from "@/components/virtual-list";
import { cn } from "@/lib/utils";

import { BasePicker } from "../base-picker";
import { ChangedFiles } from "../changed-files";
import { FileViewToggle } from "../file-view-toggle";
import { GitMainSwitch } from "../git-main-switch";
import { HistoryItem } from "../history-item";
import { useService } from "./use-service";

/**
 * "What did this branch change since it forked from X?" — the question you
 * ask when reviewing an agent's worktree (GitLens Search & Compare, WebStorm
 * Compare with Branch). Diff runs from the merge base, so other people's work
 * landing on X afterwards does not show up. Changed files on the left, commits
 * in a resizable collapsible panel on the right.
 */
export function CompareView() {
  const {
    layout,
    commitsPanel,
    commitsCollapsed,
    setCommitsCollapsed,
    toggleCommits,
    worktree,
    actions,
    selectedPath,
    onOpenFile,
    repoLoading,
    base,
    target,
    mode,
    withUncommitted,
    error,
    d,
    view,
    setView,
    add,
    del,
    suggestions,
    onBaseChange,
    onTargetChange,
    onModeChange,
    onSwap,
    onWithUncommittedChange,
    reviewed,
    stale,
    commentCounts,
  } = useService();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="@container flex min-h-11 min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-border/70 px-3 py-1.5 text-[13px]">
        <GitMainSwitch />
        <span className="shrink-0 text-muted-foreground">基准</span>
        <div className="flex w-40 min-w-0 @[920px]:w-48">
          <BasePicker
            worktree={worktree}
            value={base}
            suggestions={suggestions}
            ariaLabel="选择基准分支"
            onChange={onBaseChange}
          />
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              disabled={!base}
              aria-label="交换基准与目标"
              className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
              onClick={onSwap}
            >
              <ArrowLeftRight className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>交换基准与目标方向</TooltipContent>
        </Tooltip>
        <span className="shrink-0 text-muted-foreground">目标</span>
        <div className="flex w-40 min-w-0 items-center gap-1 @[920px]:w-48">
          <BasePicker
            worktree={worktree}
            value={target}
            suggestions={suggestions}
            placeholder="工作区 / HEAD"
            ariaLabel="选择对比目标"
            onChange={(t) => onTargetChange(t)}
          />
          {target && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="重置对比目标为工作区"
                  className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={() => onTargetChange(null)}
                >
                  <X className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>回到对比当前工作区 / HEAD</TooltipContent>
            </Tooltip>
          )}
        </div>
        <fieldset
          aria-label="对比模式"
          className="flex shrink-0 items-center rounded-lg border-0 bg-chrome-hover/70 p-0.5 text-[12px]"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={mode === "merge_base"}
                onClick={() => onModeChange("merge_base")}
                className={cn(
                  "rounded-md px-2 py-0.5 transition-colors",
                  mode === "merge_base"
                    ? "bg-background font-medium text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                自公共祖先
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              三点对比（merge-base..target）：只看目标分支分叉后的改动，不含基准分支后来合入的内容
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={mode === "direct"}
                onClick={() => onModeChange("direct")}
                className={cn(
                  "rounded-md px-2 py-0.5 transition-colors",
                  mode === "direct"
                    ? "bg-background font-medium text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                直接对比
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              两点对比（base..target）：精确对比两棵文件树的所有差异，包含基准分支上的新增改动
            </TooltipContent>
          </Tooltip>
        </fieldset>
        {!target && (
          <label htmlFor="compare-with-uncommitted" className="flex shrink-0 items-center gap-2 text-muted-foreground">
            <Switch
              id="compare-with-uncommitted"
              size="sm"
              checked={withUncommitted}
              onCheckedChange={onWithUncommittedChange}
            />
            <span className="hidden @[860px]:inline">包含未提交的改动</span>
            <span className="@[860px]:hidden">含未提交</span>
          </label>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {d &&
            (d.mode === "direct" || !d.merge_base ? (
              <span className="min-w-0 truncate text-muted-foreground">
                {d.merge_base ? (
                  <>
                    领先 <span className="text-foreground tabular-nums">{d.ahead}</span>，落后{" "}
                    <span className="text-foreground tabular-nums">{d.behind}</span> · 直接对比两棵树
                  </>
                ) : (
                  "无共同祖先 · 直接对比两棵树"
                )}
              </span>
            ) : (
              // narrow windows cut the words, never the merge-base commit: it is the only way to open it here
              <span
                className="flex min-w-0 items-center gap-1 text-muted-foreground"
                title={`领先 ${d.ahead}，落后 ${d.behind}，从分叉点 ${d.merge_base.slice(0, 7)} 算起`}
              >
                <span className="min-w-0 truncate">
                  领先 <span className="text-foreground tabular-nums">{d.ahead}</span>，落后{" "}
                  <span className="text-foreground tabular-nums">{d.behind}</span>，从分叉点
                </span>
                <button
                  type="button"
                  className="shrink-0 font-mono text-signal hover:underline"
                  onClick={() => actions.openCommit(d.merge_base)}
                >
                  {d.merge_base.slice(0, 7)}
                </button>
                <span className="shrink-0">算起</span>
              </span>
            ))}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={commitsCollapsed ? "显示提交列表" : "隐藏提交列表"}
                aria-pressed={!commitsCollapsed}
                onClick={toggleCommits}
                className={cn(
                  "size-7 shrink-0 text-muted-foreground",
                  !commitsCollapsed && "bg-chrome-active text-foreground",
                )}
              >
                <PanelRight className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{commitsCollapsed ? "显示提交列表" : "隐藏提交列表"}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {!base ? (
        repoLoading ? (
          <PaneSkeleton rows={8} className="p-4" />
        ) : (
          <PaneMessage>选一个要对比的分支</PaneMessage>
        )
      ) : error ? (
        <PaneMessage tone="error">{error.message}</PaneMessage>
      ) : !d ? (
        <PaneSkeleton rows={8} className="p-4" />
      ) : (
        <ResizablePanelGroup className="min-h-0 flex-1" {...layout}>
          <ResizablePanel id="files" minSize="180px">
            <div className="flex h-full min-w-0 flex-col">
              <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3.5 py-1.5 text-[13px] font-semibold text-muted-foreground">
                <span>{d.files.length} 个文件</span>
                <span className="font-mono text-[11.5px] font-normal">
                  <span className="text-git-add">+{add}</span> <span className="text-git-del">−{del}</span>
                </span>
                {withUncommitted && <span className="truncate font-normal">（含未提交的改动，蓝点标出）</span>}
                <span className="ml-auto shrink-0">
                  <FileViewToggle view={view} onChange={setView} />
                </span>
              </div>
              {d.files.length === 0 ? (
                <PaneMessage>{target ? `${d.base} 到 ${d.target} 没有差别` : `和 ${d.base} 没有差别`}</PaneMessage>
              ) : (
                <ChangedFiles
                  className="px-1.5 py-1.5"
                  files={d.files}
                  view={view}
                  selectedPath={selectedPath}
                  onOpen={(f) => onOpenFile(d.base, f.path)}
                  mark={(f) => {
                    const uncommitted = !target && /^0+$/.test(f.new_oid) && f.status !== "D";
                    const commentCount = !target ? (commentCounts.get(f.path) ?? 0) : 0;
                    const isStale = !target && stale.has(f.path);
                    const isReviewed = !target && reviewed.has(f.path);
                    if (!uncommitted && commentCount === 0 && !isStale && !isReviewed) return null;
                    return (
                      <span className="flex shrink-0 items-center gap-1.5">
                        {uncommitted && (
                          <span className="size-1.5 shrink-0 rounded-full bg-signal" title="含未提交的改动" />
                        )}
                        {commentCount > 0 && (
                          <span
                            className="flex items-center gap-0.5 text-[11px] text-signal tabular-nums"
                            title={`${commentCount} 条评论`}
                          >
                            <MessageSquare className="size-3" />
                            {commentCount}
                          </span>
                        )}
                        {isStale && (
                          <span className="text-caution" title="审阅后又被修改">
                            <History className="size-3" />
                          </span>
                        )}
                        {isReviewed && (
                          <span className="text-git-add" title="已审阅">
                            <Check className="size-3" />
                          </span>
                        )}
                      </span>
                    );
                  }}
                />
              )}
            </div>
          </ResizablePanel>
          <ResizableHandle className="bg-border/70" />
          <ResizablePanel
            id="commits"
            panelRef={commitsPanel}
            collapsible
            collapsedSize="0px"
            defaultSize="340px"
            minSize="160px"
            maxSize="48%"
            groupResizeBehavior="preserve-pixel-size"
            onResize={(size) => setCommitsCollapsed(size.inPixels === 0)}
          >
            <aside className="flex h-full flex-col" aria-label="对比的提交">
              <div className="shrink-0 border-b border-border/70 px-3.5 py-1.5 text-[13px] font-semibold text-muted-foreground">
                {d.commits.length}
                {d.commits_truncated ? "+" : ""} 个提交
              </div>
              {d.commits.length === 0 ? (
                <PaneMessage>
                  {target ? `${d.base} 到 ${d.target} 之间没有新提交` : "没有新提交，改动都还没提交"}
                </PaneMessage>
              ) : (
                <VirtualList
                  className="px-1.5 py-1.5"
                  items={d.commits}
                  getKey={(c) => c.sha}
                  estimateSize={56}
                  renderItem={(c) => (
                    <HistoryItem commit={c} note={null} selected={false} onClick={() => actions.openCommit(c.sha)} />
                  )}
                />
              )}
            </aside>
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
    </div>
  );
}

"use client";

import { Archive, Crosshair, GitCommitHorizontal, GitFork, GitMerge, PanelRight } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneSkeleton } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { GRAPH_COLS } from "../../constants";
import { CommitCompareDetails } from "../commit-compare-details";
import { CommitDetails } from "../commit-details";
import { CommitMenuItems } from "../commit-menu-items";
import { CommitRow } from "../commit-row";
import { GitMainSwitch } from "../git-main-switch";
import { GraphSearch } from "../graph-search";
import { useService } from "./use-service";

/**
 * The Git view's main area (GitLens Commit Graph / WebStorm Log): graph +
 * message, author, date and id in columns; the selected commit's message and
 * changed files in a resizable, collapsible panel on the right.
 */
export function GraphView() {
  const {
    worktree,
    actions,
    openCommit,
    openPath,
    query,
    scope,
    onScopeChange,
    q,
    rows,
    selected,
    compareSecond,
    comparePair,
    compareOpenPath,
    clearCompare,
    onOpenCompareFile,
    onOpenCompareView,
    onSelectRow,
    hasHead,
    jumpToHead,
    scroller,
    totalSize,
    visible,
    laneXs,
    onKeyDown,
    dateCol,
    layout,
    detailsPanel,
    detailsCollapsed,
    setDetailsCollapsed,
    toggleDetails,
    firstParent,
    toggleFirstParent,
    includeStashes,
    toggleIncludeStashes,
    forkData,
    forkOn,
    dimmed,
    toggleFork,
    uncommitted,
  } = useService();

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ "--graph-date-col": dateCol } as CSSProperties}>
      <div className="@container flex min-h-11 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border/70 px-3 py-1.5">
        <GitMainSwitch />
        <Select value={scope} onValueChange={onScopeChange}>
          <SelectTrigger
            size="sm"
            className="h-7 w-auto gap-1 rounded-lg border-0 bg-transparent px-2 text-[13px] shadow-none hover:bg-chrome-hover dark:bg-transparent dark:hover:bg-chrome-hover"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value="current">当前分支</SelectItem>
            <SelectItem value="local">本地分支</SelectItem>
            <SelectItem value="all">全部分支</SelectItem>
          </SelectContent>
        </Select>
        <GraphSearch worktree={worktree} />
        {query && q.data && (
          <span className="shrink-0 text-[12.5px] text-muted-foreground">
            {rows.length}
            {q.hasNextPage ? "+" : ""} 个匹配的提交
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {hasHead && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="定位到 HEAD"
                  onClick={jumpToHead}
                  className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
                >
                  <Crosshair className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>定位到当前分支 HEAD</TooltipContent>
            </Tooltip>
          )}
          {scope === "all" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={includeStashes}
                  onClick={toggleIncludeStashes}
                  className={cn(
                    "h-7 gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground",
                    includeStashes && "bg-chrome-active text-foreground",
                  )}
                >
                  <Archive className="size-3.5" />
                  含储藏
                </Button>
              </TooltipTrigger>
              <TooltipContent>在全部分支提交图中同时显示 Stash 节点</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={firstParent}
                onClick={toggleFirstParent}
                className={cn(
                  "h-7 gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground",
                  firstParent && "bg-chrome-active text-foreground",
                )}
              >
                <GitMerge className="size-3.5" />
                折叠合并
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              {firstParent
                ? "只沿每个提交的第一个父提交看：合并进来的提交已收起，每次合并只占一行；点击展开"
                : "只沿第一个父提交看（git log --first-parent）：合并进来的提交收起，每次合并只占一行"}
            </TooltipContent>
          </Tooltip>
          {forkData &&
            (forkData.own.length === 0 ? (
              <span className="flex min-w-0 items-center gap-1.5 px-2 text-[13px] text-muted-foreground">
                <GitFork className="size-3.5 shrink-0" />
                <span className="truncate">没有 {forkData.base} 之外的新提交</span>
              </span>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={forkOn}
                    onClick={toggleFork}
                    className={cn(
                      "h-7 gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground tabular-nums",
                      forkOn && "bg-chrome-active text-foreground",
                    )}
                  >
                    <GitFork className="size-3.5" />
                    领先 {forkData.ahead} · 落后 {forkData.behind}
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="max-w-72">
                  {forkData.own_truncated
                    ? `相对 ${forkData.base}：本分支自己的提交太多，不再标出分叉点`
                    : `相对 ${forkData.base}：${forkOn ? "分叉点之前、与它共有的提交已变淡；点击取消" : "点击让分叉点之前的提交变淡，只突出本分支自己的提交"}`}
                </TooltipContent>
              </Tooltip>
            ))}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={detailsCollapsed ? "显示提交详情" : "隐藏提交详情"}
                aria-pressed={!detailsCollapsed}
                onClick={toggleDetails}
                className={cn(
                  "size-7 rounded-lg text-muted-foreground",
                  !detailsCollapsed && "bg-chrome-active text-foreground",
                )}
              >
                <PanelRight className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{detailsCollapsed ? "显示提交详情" : "隐藏提交详情"}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <ResizablePanelGroup className="min-h-0 flex-1" {...layout}>
        <ResizablePanel id="graph" minSize="180px">
          <div className="@container flex h-full min-w-0 flex-col">
            <div
              className={cn(
                "grid shrink-0 gap-3 border-b border-border/70 px-3 py-2 text-[12.5px] text-muted-foreground",
                GRAPH_COLS,
              )}
            >
              <span>提交</span>
              <span className="hidden @[560px]:inline">作者</span>
              <span className="hidden @[420px]:inline">日期</span>
              <span className="hidden @[680px]:inline">提交号</span>
            </div>
            {uncommitted > 0 && (
              <Link
                href="/changes"
                className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[13px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
                title="查看工作区里还没提交的改动"
              >
                <span className="ml-[3px] size-2.5 shrink-0 rounded-full border-[1.5px] border-dashed border-signal" />
                <span className="text-foreground">未提交的改动</span>
                <span className="tabular-nums">{uncommitted} 个文件</span>
              </Link>
            )}
            {q.error ? (
              <p className="p-4 text-sm text-destructive">读取提交历史失败：{q.error.message}</p>
            ) : !q.data ? (
              <PaneSkeleton rows={10} className="px-4 py-4" />
            ) : rows.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">没有匹配的提交</p>
            ) : (
              <ListContextMenu
                items={(sha) => {
                  const c = rows.find((r) => r.commit.sha === sha)?.commit;
                  return c ? <CommitMenuItems commit={c} actions={actions} /> : null;
                }}
              >
                <div
                  ref={scroller}
                  className="min-h-0 flex-1 overflow-y-auto outline-none"
                  tabIndex={0}
                  role="listbox"
                  aria-label="提交"
                  onKeyDown={onKeyDown}
                >
                  <div className="relative" style={{ height: totalSize }}>
                    {visible.map((v) => {
                      const row = rows[v.index];
                      return (
                        <CommitRow
                          key={row.commit.sha}
                          row={row}
                          xs={laneXs}
                          top={v.start}
                          selected={row.commit.sha === selected}
                          secondarySelected={row.commit.sha === compareSecond}
                          dim={dimmed ? !dimmed.has(row.commit.sha) : false}
                          forkPoint={!!forkData && forkData.own.length > 0 && forkData.merge_base === row.commit.sha}
                          onSelect={onSelectRow}
                          actions={actions}
                        />
                      );
                    })}
                  </div>
                </div>
              </ListContextMenu>
            )}
          </div>
        </ResizablePanel>
        <ResizableHandle className="bg-border/70" />
        <ResizablePanel
          id="details"
          panelRef={detailsPanel}
          collapsible
          collapsedSize="0px"
          defaultSize="340px"
          minSize="160px"
          maxSize="48%"
          groupResizeBehavior="preserve-pixel-size"
          onResize={(size) => setDetailsCollapsed(size.inPixels === 0)}
        >
          <aside className="flex h-full flex-col" aria-label="提交详情">
            {comparePair ? (
              <CommitCompareDetails
                key={`${comparePair.base}:${comparePair.target}`}
                worktree={worktree}
                base={comparePair.base}
                target={comparePair.target}
                openPath={compareOpenPath}
                onClear={clearCompare}
                onOpenInCompare={onOpenCompareView}
                onOpenFile={onOpenCompareFile}
              />
            ) : selected ? (
              <CommitDetails
                key={selected}
                worktree={worktree}
                sha={selected}
                openPath={openCommit === selected ? openPath : null}
                actions={actions}
              />
            ) : !q.data && !q.error ? (
              <PaneSkeleton rows={6} className="p-4" />
            ) : (
              <div className="m-auto flex max-w-52 flex-col items-center gap-2 px-6 text-center text-muted-foreground">
                <GitCommitHorizontal className="size-7 stroke-[1.3] opacity-45" aria-hidden />
                <p className="text-[13px] text-foreground/75">选择一个提交查看详情</p>
                <p className="text-[11.5px] leading-relaxed">
                  双击或按 Enter 打开完整 diff；按住 ⌘/Shift 点击两个提交可直接对比
                </p>
              </div>
            )}
          </aside>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

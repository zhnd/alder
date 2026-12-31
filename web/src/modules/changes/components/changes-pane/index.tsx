"use client";

import { ArrowDownAZ, BookmarkPlus, Clock, RotateCcw } from "lucide-react";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FileViewToggle } from "@/modules/git/components/file-view-toggle";

import type { ChangeStatusFilter } from "../../changes-view-store";
import { kindIn } from "../../libs";
import { ChangeDirRow } from "../change-dir-row";
import { ChangeGroupRow } from "../change-group-row";
import { ChangeRow } from "../change-row";
import { ChangesFilter } from "../changes-filter";
import { CommentsPanel } from "../comments-panel";
import { CheckpointStrip } from "./checkpoint-strip";
import { ROW } from "./constants";
import { renderChangeMenuItems } from "./context-menu";
import { useService } from "./use-service";

const CHIP_BTN =
  "flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] tabular-nums transition-colors hover:bg-chrome-hover";

/**
 * Uncommitted changes in VS Code's groups (conflicts, staged, unstaged), each
 * virtualized as a flat list or compacted directory tree, with path & status
 * filtering, recent-edit sorting, shared context menu, folder batch review,
 * agent-turn checkpoints, review progress bar and undoable reset.
 */
export function ChangesPane() {
  const {
    worktree,
    sidebarTab,
    setSidebarTab,
    activeCommentCount,
    changes,
    checkpoints,
    checkpointId,
    checkpoint,
    checkpointLoading,
    checkpointError,
    setCheckpointId,
    creatingCheckpoint,
    onCreateCheckpoint,
    onDropCheckpoint,
    onOpen,
    openFile,
    showFileHistory,
    openFileComment,
    editor,
    copyText,
    revealFinder,
    revealTree,
    selected,
    touched,
    count,
    filter,
    setFilter,
    statusFilter,
    setStatusFilter,
    sortOrder,
    setSortOrder,
    fileView,
    setFileView,
    reviewed,
    reviewedCount,
    unreviewedCount,
    stale,
    staleCount,
    commentedFileCount,
    commentCounts,
    onToggleReviewed,
    onToggleDirReviewed,
    onMarkGroupReviewed,
    isDirAllReviewed,
    onClearReviewed,
    toggleDir,
    toggleGroup,
    rows,
    rowByKey,
    groupListByKey,
    noMatch,
    scroller,
    totalSize,
    items,
  } = useService();

  const toggleStatus = (next: ChangeStatusFilter) => setStatusFilter(statusFilter === next ? "all" : next);
  const showStatusStrip =
    count > 0 && (reviewedCount > 0 || staleCount > 0 || commentedFileCount > 0 || statusFilter !== "all");
  const progress = count > 0 ? Math.round((reviewedCount / count) * 100) : 0;

  const menuItems = (key: string) =>
    renderChangeMenuItems(key, {
      worktree,
      rowByKey,
      groupListByKey,
      reviewed,
      editor,
      onOpen,
      openFile,
      showFileHistory,
      openFileComment,
      copyText,
      revealFinder,
      revealTree,
      onToggleReviewed,
      onToggleDirReviewed,
      onMarkGroupReviewed,
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 px-2.5">
        <div role="tablist" aria-label="改动侧栏视图" className="flex items-center gap-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "files"}
            onClick={() => setSidebarTab("files")}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-semibold tracking-tight transition-colors",
              sidebarTab === "files"
                ? "bg-chrome-active text-foreground"
                : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
            )}
          >
            <span>改动</span>
            {count > 0 && (
              <span className="text-[11.5px] font-normal text-muted-foreground tabular-nums">
                {reviewedCount > 0 ? (
                  <span className="text-git-add" title={`已审阅 ${reviewedCount} / ${count} 个文件`}>
                    {reviewedCount}/{count}
                  </span>
                ) : (
                  count
                )}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "comments"}
            onClick={() => setSidebarTab("comments")}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-semibold tracking-tight transition-colors",
              sidebarTab === "comments"
                ? "bg-chrome-active text-foreground"
                : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
            )}
          >
            <span>评论</span>
            {activeCommentCount > 0 && (
              <span className="text-[11.5px] font-medium text-signal tabular-nums">{activeCommentCount}</span>
            )}
          </button>
        </div>
        {sidebarTab === "files" && (
          <div className="ml-auto flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="记录检查点"
                  disabled={creatingCheckpoint}
                  onClick={onCreateCheckpoint}
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground disabled:opacity-40"
                >
                  <BookmarkPlus className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>记录当前改动为轮次检查点（之后可只看自检查点以来的改动）</TooltipContent>
            </Tooltip>
            {count > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={sortOrder === "recent" ? "当前按最近修改排序，点击改为按路径排序" : "按最近修改排序"}
                    aria-pressed={sortOrder === "recent"}
                    onClick={() => setSortOrder(sortOrder === "recent" ? "path" : "recent")}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground",
                      sortOrder === "recent" && "bg-chrome-active text-foreground",
                    )}
                  >
                    {sortOrder === "recent" ? <Clock className="size-3.5" /> : <ArrowDownAZ className="size-3.5" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {sortOrder === "recent" ? "按最近修改排序（点击切回按路径）" : "按路径排序（点击改为按最近修改）"}
                </TooltipContent>
              </Tooltip>
            )}
            {count > 0 && <FileViewToggle view={fileView} onChange={setFileView} />}
          </div>
        )}
      </div>
      {sidebarTab === "comments" ? (
        <CommentsPanel variant="docked" />
      ) : (
        <>
          <CheckpointStrip
            checkpoints={checkpoints}
            checkpointId={checkpointId}
            onSelect={setCheckpointId}
            onDrop={onDropCheckpoint}
          />
          {checkpointError ? (
            <PaneMessage tone="error">读取检查点失败：{checkpointError.message}</PaneMessage>
          ) : changes.error ? (
            <PaneMessage tone="error">读取改动失败：{changes.error.message}</PaneMessage>
          ) : !changes.data || checkpointLoading ? (
            <PaneSkeleton rows={7} />
          ) : count === 0 ? (
            // the main area says it in full; here one quiet line
            <PaneMessage>{checkpoint ? `自「${checkpoint.label}」以来没有新改动` : "没有改动"}</PaneMessage>
          ) : (
            <>
              <ChangesFilter value={filter} onChange={setFilter} />
              {showStatusStrip && (
                <div className="px-2.5 pb-2">
                  {reviewedCount > 0 && (
                    <div className="mb-1.5 h-[2px] w-full overflow-hidden rounded-full bg-chrome-hover" aria-hidden>
                      <div
                        className="h-full rounded-full bg-git-add transition-[width] duration-200"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => setStatusFilter("all")}
                      aria-pressed={statusFilter === "all"}
                      className={cn(CHIP_BTN, statusFilter === "all" && "bg-chrome-active font-medium text-foreground")}
                    >
                      全部 {count}
                    </button>
                    {(statusFilter === "unreviewed" || (unreviewedCount > 0 && unreviewedCount < count)) && (
                      <button
                        type="button"
                        onClick={() => toggleStatus("unreviewed")}
                        aria-pressed={statusFilter === "unreviewed"}
                        className={cn(
                          CHIP_BTN,
                          statusFilter === "unreviewed" && "bg-chrome-active font-medium text-foreground",
                        )}
                      >
                        未阅 {unreviewedCount}
                      </button>
                    )}
                    {(statusFilter === "stale" || staleCount > 0) && (
                      <button
                        type="button"
                        onClick={() => toggleStatus("stale")}
                        aria-pressed={statusFilter === "stale"}
                        className={cn(
                          CHIP_BTN,
                          "text-caution",
                          statusFilter === "stale" && "bg-caution-soft font-medium",
                        )}
                      >
                        待复审 {staleCount}
                      </button>
                    )}
                    {(statusFilter === "commented" || commentedFileCount > 0) && (
                      <button
                        type="button"
                        onClick={() => toggleStatus("commented")}
                        aria-pressed={statusFilter === "commented"}
                        className={cn(
                          CHIP_BTN,
                          "text-signal",
                          statusFilter === "commented" && "bg-signal-soft font-medium",
                        )}
                      >
                        有评论 {commentedFileCount}
                      </button>
                    )}
                    {(reviewedCount > 0 || staleCount > 0) && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="重置已审阅标记"
                            onClick={onClearReviewed}
                            className="ml-auto flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
                          >
                            <RotateCcw className="size-3" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>重置已审阅标记（可撤销）</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>
              )}
              {noMatch ? (
                <div className="flex flex-col items-start gap-1.5 px-3 py-3 text-[13px] text-muted-foreground">
                  <span>没有匹配的改动文件</span>
                  {(filter || statusFilter !== "all") && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilter("");
                        setStatusFilter("all");
                      }}
                      className="text-[12.5px] text-signal hover:underline"
                    >
                      显示全部改动
                    </button>
                  )}
                </div>
              ) : (
                <ListContextMenu items={menuItems}>
                  <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
                    <div className="relative" role="listbox" aria-label="改动的文件" style={{ height: totalSize }}>
                      {items.map((v) => {
                        const row = rows[v.index];
                        return (
                          <div key={v.key} className="absolute inset-x-0" style={{ top: v.start, height: ROW }}>
                            {row.kind === "group" ? (
                              <ChangeGroupRow
                                menuKey={row.key}
                                group={row.group}
                                count={row.count}
                                open={row.open}
                                onToggle={toggleGroup}
                              />
                            ) : row.kind === "dir" ? (
                              <ChangeDirRow
                                menuKey={row.key}
                                dir={row.dir}
                                group={row.group}
                                depth={row.depth}
                                open={row.open}
                                allReviewed={isDirAllReviewed(row.dir)}
                                onToggle={toggleDir}
                                onToggleReviewed={onToggleDirReviewed}
                              />
                            ) : (
                              <ChangeRow
                                menuKey={row.key}
                                change={row.change}
                                group={row.group}
                                kind={kindIn(row.change, row.group)}
                                depth={row.depth}
                                showDir={row.showDir}
                                selected={row.key === selected}
                                reviewed={reviewed.has(row.change.path)}
                                stale={stale.has(row.change.path)}
                                comments={commentCounts.get(row.change.path) ?? 0}
                                touchedAt={touched.get(row.change.path)}
                                onOpen={onOpen}
                                onToggleReviewed={onToggleReviewed}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </ListContextMenu>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

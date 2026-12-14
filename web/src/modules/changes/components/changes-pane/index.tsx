"use client";

import { ArrowDownAZ, BookmarkPlus, Clock, Flag, RotateCcw, X } from "lucide-react";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneHeader, PaneMessage, PaneSkeleton } from "@/components/pane";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FileViewToggle } from "@/modules/git/components/file-view-toggle";

import type { ChangeStatusFilter } from "../../changes-view-store";
import { GROUP_TITLE } from "../../constants";
import { kindIn, treeOrder } from "../../libs";
import { ChangeDirRow } from "../change-dir-row";
import { ChangeGroupRow } from "../change-group-row";
import { ChangeRow } from "../change-row";
import { ChangesFilter } from "../changes-filter";
import { ROW } from "./constants";
import { useService } from "./use-service";

const CHIP_BTN =
  "flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] tabular-nums transition-colors hover:bg-chrome-hover";

/**
 * Uncommitted changes in VS Code's groups (conflicts, staged, unstaged), each
 * virtualized as a flat list or compacted directory tree, with path & status
 * filtering, recent-edit sorting, shared context menu, folder batch review,
 * review progress bar and undoable reset.
 */
export function ChangesPane() {
  const {
    worktree,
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

  const menuItems = (key: string) => {
    const row = rowByKey.get(key);
    if (!row) return null;
    if (row.kind === "file") {
      const c = row.change;
      const kind = kindIn(c, row.group);
      const isReviewed = reviewed.has(c.path);
      const abs = `${worktree}/${c.path}`;
      return (
        <>
          {kind !== "deleted" && <ContextMenuItem onSelect={() => openFile(c.path)}>打开源文件</ContextMenuItem>}
          <ContextMenuItem onSelect={() => onToggleReviewed(c)}>
            {isReviewed ? "取消已审阅标记" : "标记为已审阅"}
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => {
              onOpen(c, row.group);
              openFileComment(c.path);
            }}
          >
            添加文件整体意见
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => copyText(c.path, "已复制相对路径")}>复制相对路径</ContextMenuItem>
          <ContextMenuItem onSelect={() => copyText(abs, "已复制路径")}>复制路径</ContextMenuItem>
          <ContextMenuSeparator />
          {kind !== "deleted" && <ContextMenuItem onSelect={() => revealTree(c.path)}>在文件树中定位</ContextMenuItem>}
          <ContextMenuItem onSelect={() => showFileHistory(c.path)}>查看文件历史</ContextMenuItem>
          {kind !== "deleted" && (
            <ContextMenuItem onSelect={() => revealFinder(c.path)}>在 Finder 中显示</ContextMenuItem>
          )}
          {kind !== "deleted" && editor && (
            <ContextMenuItem onSelect={() => editor.open(abs)}>{editor.label}</ContextMenuItem>
          )}
        </>
      );
    }
    if (row.kind === "dir") {
      const dirFiles = treeOrder(row.dir);
      const allDone = dirFiles.length > 0 && dirFiles.every((f) => reviewed.has(f.path));
      return (
        <>
          {!allDone && (
            <ContextMenuItem onSelect={() => onToggleDirReviewed(row.dir, true)}>
              将此目录下 {dirFiles.length} 个文件全部标为已阅
            </ContextMenuItem>
          )}
          {dirFiles.some((f) => reviewed.has(f.path)) && (
            <ContextMenuItem onSelect={() => onToggleDirReviewed(row.dir, false)}>
              取消此目录下文件的已阅标记
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => copyText(row.dir.path, "已复制目录相对路径")}>
            复制目录相对路径
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => revealFinder(row.dir.path)}>在 Finder 中显示</ContextMenuItem>
        </>
      );
    }
    const list = groupListByKey.get(row.group) ?? [];
    const allDone = list.length > 0 && list.every((f) => reviewed.has(f.path));
    return (
      <>
        {!allDone && (
          <ContextMenuItem onSelect={() => onMarkGroupReviewed(row.group, true)}>
            将「{GROUP_TITLE[row.group]}」全部标为已阅（{list.length}）
          </ContextMenuItem>
        )}
        {list.some((f) => reviewed.has(f.path)) && (
          <ContextMenuItem onSelect={() => onMarkGroupReviewed(row.group, false)}>
            取消「{GROUP_TITLE[row.group]}」已阅标记
          </ContextMenuItem>
        )}
      </>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader title="改动" hint={count === 0 && !checkpointId ? "相对 HEAD，含未跟踪" : undefined}>
        {count > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {reviewedCount > 0 ? (
              <span className="text-git-add" title={`已审阅 ${reviewedCount} / ${count} 个文件`}>
                {reviewedCount}/{count}
              </span>
            ) : (
              count
            )}
          </span>
        )}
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
      </PaneHeader>
      {checkpoints.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-border/60 px-2.5 py-1.5 [scrollbar-width:none]">
          <button
            type="button"
            onClick={() => setCheckpointId(null)}
            aria-pressed={checkpointId === null}
            className={cn(
              CHIP_BTN,
              checkpointId === null
                ? "bg-chrome-active font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            相对 HEAD
          </button>
          {checkpoints.slice(0, 6).map((cp) => {
            const active = checkpointId === cp.id;
            return (
              <span
                key={cp.id}
                className={cn(
                  "group/cp flex h-5 shrink-0 items-center rounded transition-colors",
                  active ? "bg-signal-soft text-signal" : "text-muted-foreground hover:bg-chrome-hover",
                )}
              >
                <button
                  type="button"
                  onClick={() => setCheckpointId(active ? null : cp.id)}
                  aria-pressed={active}
                  title={`查看自「${cp.label}」以来的所有文件改动`}
                  className={cn("flex h-5 items-center gap-1 px-1.5 text-[11.5px]", active && "font-medium")}
                >
                  <Flag className="size-2.5 shrink-0" />
                  <span className="max-w-28 truncate">{cp.label}</span>
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${cp.label}`}
                  title="删除检查点"
                  onClick={() => onDropCheckpoint(cp.id)}
                  className="mr-0.5 flex size-4 items-center justify-center rounded opacity-0 hover:bg-chrome-active hover:text-foreground group-hover/cp:opacity-100 focus-visible:opacity-100"
                >
                  <X className="size-2.5" />
                </button>
              </span>
            );
          })}
        </div>
      )}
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
                {unreviewedCount > 0 && unreviewedCount < count && (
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
                {staleCount > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleStatus("stale")}
                    aria-pressed={statusFilter === "stale"}
                    className={cn(CHIP_BTN, "text-caution", statusFilter === "stale" && "bg-caution-soft font-medium")}
                  >
                    待复审 {staleCount}
                  </button>
                )}
                {commentedFileCount > 0 && (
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
    </div>
  );
}

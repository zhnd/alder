import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api, type Change, keys } from "@/api";
import { useEditor } from "@/lib/editor-links";
import { type Preferences, usePreferences } from "@/lib/state/preferences";
import { useOpenFile, useRevealInExplorer } from "@/modules/files/navigation";
import { useShowFileHistory } from "@/modules/git/navigation";
import { useTouches } from "@/modules/workbench/activity";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import {
  type ChangeSortOrder,
  type ChangeStatusFilter,
  type ChangesSidebarTab,
  useChangesView,
  useChangesViewState,
} from "../../changes-view-store";
import { isActiveComment, useComments } from "../../comments-store";
import { flattenChangeTree, groupKey, treeOrder } from "../../libs";
import { useReview } from "../../navigation";
import { useReviewedPaths, useReviewedStore, useStalePaths } from "../../reviewed-store";
import type { ChangeDir, ChangeGroup, ChangeRowItem } from "../../types";
import { useMarkReviewed, useMarkReviewedMany } from "../../use-mark-reviewed";
import { useOpenFileComment } from "../../use-review-comments";
import { useVisibleChanges } from "../../use-visible-changes";
import { FRESH_MS, ROW } from "./constants";

export function useService() {
  const worktree = useOpenWorktree();
  const review = useReview();
  const openFile = useOpenFile();
  const revealInExplorer = useRevealInExplorer();
  const showFileHistory = useShowFileHistory();
  const openFileComment = useOpenFileComment(worktree);
  const editor = useEditor();

  const qc = useQueryClient();
  const setCombinedPart = useChangesView((s) => s.setCombinedPart);
  const onOpen = useCallback(
    (change: Change, group: ChangeGroup) => {
      setCombinedPart(worktree, false);
      review(change.path, group);
    },
    [review, setCombinedPart, worktree],
  );
  const {
    changes,
    checkpointId,
    checkpoint,
    checkpointLoading,
    checkpointError,
    all,
    filter,
    statusFilter,
    sortOrder,
    closed,
    closedGroups,
    view: fileView,
    groups,
    current,
  } = useVisibleChanges(worktree);

  const checkpointsQ = useQuery({
    queryKey: keys.checkpoints(worktree),
    queryFn: () => api.checkpointList(worktree),
  });
  const checkpoints = checkpointsQ.data ?? [];
  const setCheckpointIdAction = useChangesView((s) => s.setCheckpointId);
  const setCheckpointId = useCallback(
    (id: string | null) => setCheckpointIdAction(worktree, id),
    [setCheckpointIdAction, worktree],
  );
  const [creatingCheckpoint, setCreatingCheckpoint] = useState(false);
  const onCreateCheckpoint = useCallback(async () => {
    if (creatingCheckpoint) return;
    setCreatingCheckpoint(true);
    try {
      const cp = await api.checkpointCreate(worktree, null);
      await qc.invalidateQueries({ queryKey: keys.checkpoints(worktree) });
      toast.success(`已记录「${cp.label}」`, {
        description: cp.file_count > 0 ? `已保存 ${cp.file_count} 个改动文件作为基准` : "以当前干净工作区为基准",
      });
    } catch (e) {
      toast.error("记录检查点失败", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setCreatingCheckpoint(false);
    }
  }, [creatingCheckpoint, worktree, qc]);

  const onDropCheckpoint = useCallback(
    async (id: string) => {
      try {
        await api.checkpointDrop(worktree, id);
        if (checkpointId === id) setCheckpointId(null);
        await qc.invalidateQueries({ queryKey: keys.checkpoints(worktree) });
      } catch (e) {
        toast.error("删除检查点失败", { description: e instanceof Error ? e.message : String(e) });
      }
    },
    [worktree, checkpointId, setCheckpointId, qc],
  );
  // the row under review: the file in the location as its group shows it, else the side bar's first
  const selected = current ? groupKey(current.group, current.change.path) : null;
  const touches = useTouches(worktree);

  const setPreference = usePreferences((s) => s.set);
  const setFileView = (v: Preferences["fileView"]) => setPreference("fileView", v);

  const { sidebarTab } = useChangesViewState(worktree);
  const setSidebarTabAction = useChangesView((s) => s.setSidebarTab);
  const setSidebarTab = useCallback(
    (tab: ChangesSidebarTab) => setSidebarTabAction(worktree, tab),
    [setSidebarTabAction, worktree],
  );

  const setFilterAction = useChangesView((s) => s.setFilter);
  const setStatusFilterAction = useChangesView((s) => s.setStatusFilter);
  const setSortOrderAction = useChangesView((s) => s.setSortOrder);
  const toggleDirAction = useChangesView((s) => s.toggleDir);
  const toggleGroupAction = useChangesView((s) => s.toggleGroup);
  const setFilter = useCallback((f: string) => setFilterAction(worktree, f), [setFilterAction, worktree]);
  const setStatusFilter = useCallback(
    (f: ChangeStatusFilter) => setStatusFilterAction(worktree, f),
    [setStatusFilterAction, worktree],
  );
  const setSortOrder = useCallback(
    (order: ChangeSortOrder) => setSortOrderAction(worktree, order),
    [setSortOrderAction, worktree],
  );
  const toggleDir = useCallback(
    (group: ChangeGroup, path: string) => toggleDirAction(worktree, group, path),
    [toggleDirAction, worktree],
  );
  const toggleGroup = useCallback(
    (group: ChangeGroup) => toggleGroupAction(worktree, group),
    [toggleGroupAction, worktree],
  );
  const closedSet = useMemo(() => new Set(closed), [closed]);

  const reviewedList = useReviewedPaths(worktree);
  const reviewed = useMemo(() => new Set(reviewedList), [reviewedList]);
  const staleList = useStalePaths(worktree);
  const stale = useMemo(() => new Set(staleList), [staleList]);
  const markReviewed = useMarkReviewed(worktree);
  const markReviewedMany = useMarkReviewedMany(worktree);
  const clearReviewedAction = useReviewedStore((s) => s.clear);
  const restoreReviewedAction = useReviewedStore((s) => s.restore);
  const dropTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onToggleReviewed = useCallback(
    (change: Change) => markReviewed(change.path, change.old_path, !reviewed.has(change.path)),
    [markReviewed, reviewed],
  );

  const onToggleDirReviewed = useCallback(
    (dir: ChangeDir, next: boolean) => {
      const dirFiles = treeOrder(dir);
      markReviewedMany(dirFiles, next);
    },
    [markReviewedMany],
  );

  const onMarkGroupReviewed = useCallback(
    (group: ChangeGroup, next: boolean) => {
      const g = groups.find((x) => x.group === group);
      if (!g) return;
      markReviewedMany(g.list, next);
    },
    [groups, markReviewedMany],
  );

  const onClearReviewed = useCallback(() => {
    const prevReviewed = [...reviewedList];
    const prevStale = [...staleList];
    if (prevReviewed.length === 0 && prevStale.length === 0) return;
    if (dropTimer.current) clearTimeout(dropTimer.current);
    // keep snapshots on disk briefly so "撤销" restores diff-since-review intact
    clearReviewedAction(worktree, false);
    const timer = setTimeout(() => {
      void api.dropSnapshots(worktree);
      if (dropTimer.current === timer) dropTimer.current = null;
    }, 6500);
    dropTimer.current = timer;
    toast(`已重置 ${prevReviewed.length + prevStale.length} 个文件的审阅标记`, {
      action: {
        label: "撤销",
        onClick: () => {
          clearTimeout(timer);
          if (dropTimer.current === timer) dropTimer.current = null;
          restoreReviewedAction(worktree, prevReviewed, prevStale);
        },
      },
    });
  }, [worktree, reviewedList, staleList, clearReviewedAction, restoreReviewedAction]);

  // path -> touch time, for files touched recently
  const touched = useMemo(() => {
    const m = new Map<string, number>();
    const cutoff = Date.now() - FRESH_MS;
    for (const t of touches) if (t.at > cutoff) m.set(t.path, t.at);
    return m;
  }, [touches]);

  const comments = useComments(worktree);
  const activeCommentCount = useMemo(() => comments.filter(isActiveComment).length, [comments]);
  // active (unresolved) review comments per file, a small mark on its row
  const commentCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) if (c.path && isActiveComment(c)) m.set(c.path, (m.get(c.path) ?? 0) + 1);
    return m;
  }, [comments]);

  const count = all.length;
  const reviewedCount = useMemo(() => all.filter((c) => reviewed.has(c.path)).length, [all, reviewed]);
  const staleCount = useMemo(() => all.filter((c) => stale.has(c.path)).length, [all, stale]);
  const unreviewedCount = count - reviewedCount;
  const commentedFileCount = useMemo(() => all.filter((c) => commentCounts.has(c.path)).length, [all, commentCounts]);

  // each group: its header, then (when open) its files as a list or a tree
  const rows = useMemo((): ChangeRowItem[] => {
    const out: ChangeRowItem[] = [];
    for (const { group, list, tree } of groups) {
      const open = !closedGroups.includes(group);
      out.push({ kind: "group", key: `g:${group}`, group, count: list.length, open });
      if (!open) continue;
      if (tree) flattenChangeTree(tree, group, 0, closedSet, out);
      else
        for (const change of list)
          out.push({ kind: "file", key: groupKey(group, change.path), group, change, depth: 0, showDir: true });
    }
    return out;
  }, [groups, closedGroups, closedSet]);

  const rowByKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  const groupListByKey = useMemo(() => new Map(groups.map((g) => [g.group, g.list])), [groups]);

  // nothing matches the filters (group headers alone are not worth showing)
  const noMatch = groups.length === 0;

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    getItemKey: (i) => rows[i].key,
    overscan: 12,
  });
  // keep the reviewed file in view when it is stepped to from the main area
  const selectedIndex = rows.findIndex((r) => r.kind === "file" && r.key === selected);
  useEffect(() => {
    if (selectedIndex >= 0) virtual.scrollToIndex(selectedIndex, { align: "auto" });
  }, [selectedIndex, virtual]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(label))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };

  const revealFinder = (relPath: string) => {
    api.reveal(worktree, relPath).catch((e) => toast.error("无法在 Finder 中显示", { description: e.message }));
  };

  const revealTree = (relPath: string) => revealInExplorer(relPath);

  // Precompute directory reviewed status in a single O(N) post-order pass so scrolling never recurses per row
  const reviewedDirs = useMemo(() => {
    const set = new Set<ChangeDir>();
    const walk = (dir: ChangeDir): { count: number; allReviewed: boolean } => {
      let count = 0;
      let allReviewed = true;
      for (const child of dir.dirs.values()) {
        const sub = walk(child);
        count += sub.count;
        if (!sub.allReviewed) allReviewed = false;
      }
      for (const file of dir.files) {
        count += 1;
        if (!reviewed.has(file.path)) allReviewed = false;
      }
      if (count > 0 && allReviewed) set.add(dir);
      return { count, allReviewed };
    };
    for (const g of groups) if (g.tree) walk(g.tree);
    return set;
  }, [groups, reviewed]);

  const isDirAllReviewed = (dir: ChangeDir) => reviewedDirs.has(dir);

  return {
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
    onCreateCheckpoint: () => void onCreateCheckpoint(),
    onDropCheckpoint: (id: string) => void onDropCheckpoint(id),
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
    totalSize: virtual.getTotalSize(),
    items: virtual.getVirtualItems(),
  };
}

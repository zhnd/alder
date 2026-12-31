import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo } from "react";
import { toast } from "sonner";

import { api, keys } from "@/api";
import { hasModalDialog } from "@/lib/dialog";
import { nextDiffStyle, usePreferences } from "@/lib/state/preferences";
import type { DiffComments, DiffSource } from "@/modules/files/components/diff-viewer";
import { useDiffNav } from "@/modules/files/diff-nav-store";
import { useOpenFile } from "@/modules/files/navigation";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useChangesView, useChangesViewState } from "../../changes-view-store";
import { commentsPrompt, sortComments } from "../../comment-prompt";
import { isPendingComment, useComments, useCommentsStore } from "../../comments-store";
import { foldReason, partOf } from "../../libs";
import { useReview } from "../../navigation";
import { useReviewedPaths, useReviewedStore, useStalePaths } from "../../reviewed-store";
import type { ChangeEntry } from "../../types";
import { useCommentAnchors } from "../../use-comment-anchors";
import { useMarkReviewed } from "../../use-mark-reviewed";
import { useOpenFileComment, useReviewComments } from "../../use-review-comments";
import { useVisibleChanges } from "../../use-visible-changes";
import { isTyping, pickPrefetchNeighbors } from "./libs";

export function useService() {
  const queryClient = useQueryClient();
  const worktree = useOpenWorktree();
  // stepping follows the side bar: its filter, status filter, and tree order when it shows a tree
  // the entry under review: the one in the location (even if the filter hides it), else the side bar's first
  const { changes, checkpointId, checkpoint, all, files, current: entry } = useVisibleChanges(worktree);
  const select = useReview();
  const setFilter = useChangesView((s) => s.setFilter);
  const setStatusFilter = useChangesView((s) => s.setStatusFilter);
  const setCheckpointId = useChangesView((s) => s.setCheckpointId);
  const clearFilters = () => {
    setFilter(worktree, "");
    setStatusFilter(worktree, "all");
  };
  const exitCheckpoint = () => setCheckpointId(worktree, null);
  const reveal = useChangesView((s) => s.reveal);
  const unfoldAction = useChangesView((s) => s.unfold);
  const setWholeChangeAction = useChangesView((s) => s.setWholeChange);
  const setCombinedPartAction = useChangesView((s) => s.setCombinedPart);
  const { unfolded, wholeChange, combinedPart } = useChangesViewState(worktree);
  const openFile = useOpenFile();
  const current = entry?.change ?? null;
  const group = entry?.group ?? null;
  // a file with staged and unstaged changes: which of the two this entry shows
  const rawPart = current && group ? partOf(current, group) : null;
  const part = rawPart && !combinedPart ? rawPart : null;
  const partMode: "staged" | "unstaged" | "combined" | null = rawPart ? (combinedPart ? "combined" : rawPart) : null;
  const setPartMode = (mode: "staged" | "unstaged" | "combined") => {
    if (!current || !rawPart) return;
    if (mode === "combined") {
      setCombinedPartAction(worktree, true);
      return;
    }
    setCombinedPartAction(worktree, false);
    const targetGroup = mode === "staged" ? "staged" : "changes";
    if (group !== targetGroup) {
      reveal(worktree, current.path, targetGroup);
      select(current.path, targetGroup);
    }
  };
  const index = entry ? files.findIndex((e) => e.group === entry.group && e.change.path === entry.change.path) : -1;
  const count = files.length;
  const reviewedList = useReviewedPaths(worktree);
  const isReviewed = current ? reviewedList.includes(current.path) : false;
  const staleList = useStalePaths(worktree);
  const isStale = current ? staleList.includes(current.path) : false;
  const markReviewed = useMarkReviewed(worktree);
  const diffStyle = usePreferences((s) => s.diffStyle);
  const promptFormat = usePreferences((s) => s.promptFormat);
  const setPreference = usePreferences((s) => s.set);
  const allComments = useComments(worktree);
  const pendingComments = allComments.filter(isPendingComment);
  const openFileComment = useOpenFileComment(worktree);

  const currentPath = current?.path ?? "";
  const currentOldPath = current?.old_path ?? null;
  // What changed since the file was reviewed, for a file changed since: under the file's diff key, so the
  // live updates refresh it too. The app keeps the file as it was reviewed and diffs it (one call).
  const since = useQuery({
    queryKey: [...keys.diff(worktree, currentPath), "since-review"],
    queryFn: async () => {
      const r = await api.diffSinceReview(worktree, currentPath);
      // back as it was reviewed (a missed-change resync, an edit undone): reviewed again
      if (r?.unchanged) useReviewedStore.getState().mark(worktree, currentPath, true);
      return r;
    },
    // only where the diff's new side is the working tree: not staged part or checkpoint comparison
    enabled: !!current && isStale && !checkpointId && part !== "staged",
    staleTime: 0,
    gcTime: 20_000,
  });
  const reviewedAt = isStale && !checkpointId && part !== "staged" ? (since.data?.at ?? null) : null;
  const sinceReview = reviewedAt !== null && !wholeChange;
  const sinceDiff = since.data?.diff;
  // the diff view reads it through its own query: a new key for each answer
  const headOid = current?.head_oid ?? null;
  const indexOid = current?.index_oid ?? null;
  const source = useMemo((): DiffSource | undefined => {
    if (checkpointId) {
      return {
        queryKey: [...keys.diff(worktree, currentPath), "checkpoint", checkpointId],
        load: () => api.checkpointFileDiff(worktree, checkpointId, currentPath),
      };
    }
    if (sinceReview) {
      if (!sinceDiff) return undefined;
      return {
        queryKey: [...keys.diff(worktree, currentPath), "since-review", since.dataUpdatedAt],
        load: async () => sinceDiff,
      };
    }
    // One part of a file with both: HEAD against the index, or the index against the working tree (as VS Code
    // shows them). Under the file's diff key, so the live updates refresh it; the blob ids change with the index.
    if (part === "staged")
      return {
        queryKey: [...keys.diff(worktree, currentPath), "staged", headOid, indexOid],
        load: () => api.blobDiff(worktree, currentPath, currentOldPath, { old: headOid, new: indexOid }),
        images: { old: headOid, new: indexOid },
      };
    if (part === "unstaged")
      return {
        queryKey: [...keys.diff(worktree, currentPath), "unstaged", indexOid],
        load: () => api.blobDiff(worktree, currentPath, null, { old: indexOid, new: "worktree" }),
        images: { old: indexOid, new: null },
      };
    return undefined;
  }, [
    checkpointId,
    sinceReview,
    sinceDiff,
    worktree,
    currentPath,
    currentOldPath,
    since.dataUpdatedAt,
    part,
    headOid,
    indexOid,
  ]);

  const fold = current && !unfolded.includes(current.path) ? foldReason(current.path, current.generated) : null;
  const unfold = () => current && unfoldAction(worktree, current.path);
  const setWholeChange = (whole: boolean) => setWholeChangeAction(worktree, whole);

  /** Review another entry, opening its group and the folders that hold it so its row shows. */
  const onSelect = (next: ChangeEntry) => {
    setCombinedPartAction(worktree, false);
    reveal(worktree, next.change.path, next.group);
    select(next.change.path, next.group);
  };

  const go = (dir: 1 | -1) => {
    if (count === 0) return;
    // from a file the filter hides, ↓ goes to the first shown and ↑ to the last
    const from = index >= 0 ? index : dir === 1 ? -1 : count;
    const next = files[(from + dir + count) % count];
    if (next !== files[index]) onSelect(next);
  };

  /** Copy every pending comment of the worktree straight from the completion toast. */
  const copyAllComments = async () => {
    const store = useCommentsStore.getState();
    const pending = sortComments((store.byWorktree[worktree]?.comments ?? []).filter(isPendingComment));
    if (pending.length === 0) return;
    try {
      await navigator.clipboard.writeText(commentsPrompt(worktree, pending, promptFormat));
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
      return;
    }
    const prev = pending.map((c) => ({
      id: c.id,
      status: c.status,
      sentAt: c.sentAt,
      round: c.round,
      addressed: c.addressed,
    }));
    const nextRound = (store.byWorktree[worktree]?.comments ?? []).reduce((m, c) => Math.max(m, c.round ?? 0), 0) + 1;
    store.markSent(
      worktree,
      pending.map((c) => c.id),
    );
    let createdCheckpointId: string | null = null;
    void api
      .checkpointCreate(worktree, `第 ${nextRound} 轮发送`)
      .then((cp) => {
        createdCheckpointId = cp.id;
        queryClient.invalidateQueries({ queryKey: keys.checkpoints(worktree) });
      })
      .catch(() => {});
    toast.success(`已复制 ${pending.length} 条评论，粘贴给 agent 即可`, {
      description: "已移入「待验证」，agent 改完后可逐条核验",
      action: {
        label: "撤销",
        onClick: () => {
          store.restoreStatuses(worktree, prev);
          if (createdCheckpointId) {
            void api
              .checkpointDrop(worktree, createdCheckpointId)
              .then(() => queryClient.invalidateQueries({ queryKey: keys.checkpoints(worktree) }))
              .catch(() => {});
          }
        },
      },
    });
  };

  /** Toggle the current file's reviewed mark; marking it moves on to the next unreviewed file the side bar shows. */
  const toggleReviewed = () => {
    if (!current) return;
    if (isReviewed) {
      markReviewed(current.path, current.old_path, false);
      return;
    }
    markReviewed(current.path, current.old_path, true);
    const done = new Set([...reviewedList, current.path]);
    for (let step = 1; step <= count; step++) {
      const next = files[(Math.max(index, -1) + step + count) % count];
      if (!done.has(next.change.path)) {
        onSelect(next);
        return;
      }
    }
    // every file in the worktree is now reviewed: give crisp closure and surface pending comments
    const allReviewed = all.length > 0 && all.every((c) => done.has(c.path));
    if (allReviewed) {
      const pending = pendingComments.length;
      if (pending > 0) {
        toast.success(`全部 ${all.length} 个改动文件已审阅`, {
          description: `还有 ${pending} 条待发评论`,
          action: { label: "复制为提示词", onClick: () => void copyAllComments() },
        });
      } else {
        toast.success(`全部 ${all.length} 个改动文件已审阅`);
      }
    }
  };

  const onOpenFile = (filePath: string) => {
    const line = useDiffNav.getState().currentLine;
    openFile(filePath, line);
  };

  // Review keys (Gerrit, Reviewable): ⌥↓ / ⌥↑ or ] / [ step files, R marks reviewed and moves on,
  // N / P step change blocks, M switches split / unified, V the whole change / only what changed since review.
  const onReviewKey = useEffectEvent((e: KeyboardEvent) => {
    if (hasModalDialog()) return;
    if (isTyping(e)) return;
    // Never fire single-key review shortcuts behind open Popovers/Menus or inside CommentEditor buttons
    if (document.querySelector('[data-slot="popover-content"], [data-slot="dropdown-menu-content"]')) return;
    if (e.target instanceof Element && e.target.closest("[data-comment-editor]")) return;
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      go(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return;
    const act: Record<string, () => void> = {
      "]": () => go(1),
      "[": () => go(-1),
      r: toggleReviewed,
      n: () => useDiffNav.getState().go?.(1),
      p: () => useDiffNav.getState().go?.(-1),
      m: () => setPreference("diffStyle", nextDiffStyle(diffStyle)),
      v: () => reviewedAt !== null && setWholeChange(!wholeChange),
    };
    const run = act[e.key.length === 1 ? e.key.toLowerCase() : ""];
    if (!run) return;
    e.preventDefault();
    run();
  });

  useEffect(() => {
    window.addEventListener("keydown", onReviewKey);
    return () => window.removeEventListener("keydown", onReviewKey);
  }, []);

  // Quietly prefetch the next & previous changed files' diffs into TanStack Query cache after 120ms idle
  // so stepping through a PR (`]` / `[` / `⌥↓` / `R`) renders in 0ms without competing with the active file.
  useEffect(() => {
    const targets = pickPrefetchNeighbors({ files, index, unfolded, staleList });
    if (targets.length === 0) return;

    const timer = window.setTimeout(() => {
      for (const { entry: target, part: targetPart } of targets) {
        const c = target.change;
        let queryKey: readonly unknown[];
        let queryFn: () => ReturnType<typeof api.diff>;
        if (checkpointId) {
          queryKey = [...keys.diff(worktree, c.path), "checkpoint", checkpointId];
          queryFn = () => api.checkpointFileDiff(worktree, checkpointId, c.path);
        } else if (targetPart === "staged") {
          queryKey = [...keys.diff(worktree, c.path), "staged", c.head_oid ?? null, c.index_oid ?? null];
          queryFn = () =>
            api.blobDiff(worktree, c.path, c.old_path ?? null, { old: c.head_oid ?? null, new: c.index_oid ?? null });
        } else if (targetPart === "unstaged") {
          queryKey = [...keys.diff(worktree, c.path), "unstaged", c.index_oid ?? null];
          queryFn = () => api.blobDiff(worktree, c.path, null, { old: c.index_oid ?? null, new: "worktree" });
        } else {
          queryKey = keys.diff(worktree, c.path);
          queryFn = () => api.diff(worktree, c.path, c.old_path);
        }
        void queryClient.prefetchQuery({ queryKey, queryFn, staleTime: Number.POSITIVE_INFINITY, gcTime: 20_000 });
      }
    }, 120);

    return () => window.clearTimeout(timer);
  }, [queryClient, worktree, files, index, checkpointId, unfolded, staleList]);

  const outdated = useCommentAnchors(worktree, currentPath, currentOldPath);
  const review = useReviewComments(worktree, currentPath, outdated);
  // Comments sit on HEAD's lines (the old side) and the working tree's (the new side). When a side of this diff
  // is neither (the reviewed text, a checkpoint, the index), comments keep to the valid side.
  const commentSide =
    checkpointId || sinceReview || part === "unstaged" ? "additions" : part === "staged" ? "deletions" : null;
  const comments = useMemo(
    (): Omit<DiffComments, "render"> =>
      commentSide
        ? {
            annotations: review.annotations.filter((a) => a.side === commentSide),
            signature: `${commentSide}:${review.signature}`,
            onAdd: (range, fileDiff) => {
              if ((range.side ?? "additions") === commentSide) {
                review.onAdd(range, fileDiff);
              } else {
                toast.info(
                  commentSide === "additions"
                    ? "当前视图仅支持在新侧代码行添加评论，切回完整差异可评论旧侧"
                    : "暂存视图仅支持在旧侧代码行添加评论，切回「全部」或「未暂存」可评论新侧",
                );
              }
            },
          }
        : review,
    [commentSide, review],
  );

  return {
    worktree,
    changes: changes.data,
    checkpointId,
    checkpoint,
    exitCheckpoint,
    totalCount: all.length,
    clearFilters,
    index,
    current,
    group,
    part,
    partMode,
    setPartMode,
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
    onAddFileComment: () => current && openFileComment(current.path),
    comments,
    outdated,
  };
}

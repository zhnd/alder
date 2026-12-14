import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { api, type Change, keys, queries } from "@/api";
import { usePreferences } from "@/lib/state/preferences";
import { useTouches } from "@/modules/workbench/activity";

import { useChangesViewState } from "./changes-view-store";
import { isActiveComment, type ReviewComment, useComments } from "./comments-store";
import { GROUPS } from "./constants";
import { buildChangeTree, filterChanges, groupsOf, treeOrder } from "./libs";
import { useReviewedGroup, useReviewedPath } from "./navigation";
import { useReviewedPaths, useStalePaths } from "./reviewed-store";
import type { ChangeDir, ChangeEntry, ChangeGroup } from "./types";

const NONE: Change[] = [];
const EMPTY_STRINGS: readonly string[] = [];
const EMPTY_COMMENTS: readonly ReviewComment[] = [];
const EMPTY_TOUCHES = new Map<string, number>();

export type VisibleGroup = {
  group: ChangeGroup;
  /** Its files, filtered, in the active sort order. */
  list: Change[];
  /** The same as a tree, when the side bar shows a tree. */
  tree: ChangeDir | null;
};

/**
 * A worktree's changes as the side bar shows them: filtered by text and
 * status, split into groups (conflicts, staged, unstaged), sorted by path or
 * recent edits, and in tree order when it shows a tree. The review steps
 * through `files`, so ⌥↓ and "标为已阅" go to the next row of the side bar;
 * `current` is the entry under review.
 */
export function useVisibleChanges(worktree: string) {
  const changes = useQuery(queries.changes(worktree));
  const { filter, statusFilter, sortOrder, closed, closedGroups, checkpointId } = useChangesViewState(worktree);
  const checkpointQ = useQuery({
    queryKey: keys.checkpointDiff(worktree, checkpointId ?? ""),
    queryFn: () => api.checkpointDiff(worktree, checkpointId ?? ""),
    enabled: checkpointId !== null,
  });
  const view = usePreferences((s) => s.fileView);
  const reviewedPaths = useReviewedPaths(worktree);
  const stalePaths = useStalePaths(worktree);
  const comments = useComments(worktree);
  const touches = useTouches(worktree);
  const path = useReviewedPath();
  const group = useReviewedGroup();
  const gitAll = changes.data ?? NONE;
  const all = useMemo(() => {
    if (!checkpointId) return gitAll;
    const cpFiles = checkpointQ.data?.files;
    if (!cpFiles) return NONE;
    const byPath = new Map(gitAll.map((c) => [c.path, c]));
    return cpFiles.map((f): Change => {
      const existing = byPath.get(f.path);
      return {
        path: f.path,
        old_path: null,
        kind: f.kind,
        staged: null,
        unstaged: f.kind,
        head_oid: null,
        index_oid: null,
        generated: existing?.generated ?? null,
        mtime_ms: existing?.mtime_ms ?? null,
      };
    });
  }, [checkpointId, checkpointQ.data, gitAll]);

  const touchAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of touches) m.set(t.path, t.at);
    return m;
  }, [touches]);

  const activeReviewed = statusFilter === "unreviewed" ? reviewedPaths : EMPTY_STRINGS;
  const activeStale = statusFilter === "stale" ? stalePaths : EMPTY_STRINGS;
  const activeComments = statusFilter === "commented" ? comments : EMPTY_COMMENTS;
  const activeTouches = sortOrder === "recent" ? touchAt : EMPTY_TOUCHES;

  const filtered = useMemo(() => {
    let list = filterChanges(all, filter);
    if (statusFilter === "unreviewed") {
      const reviewed = new Set(activeReviewed);
      list = list.filter((c) => !reviewed.has(c.path));
    } else if (statusFilter === "stale") {
      const stale = new Set(activeStale);
      list = list.filter((c) => stale.has(c.path));
    } else if (statusFilter === "commented") {
      const commented = new Set(activeComments.filter(isActiveComment).map((c) => c.path));
      list = list.filter((c) => commented.has(c.path));
    }
    return list;
  }, [all, filter, statusFilter, activeReviewed, activeStale, activeComments]);

  const groups = useMemo((): VisibleGroup[] => {
    const recency =
      sortOrder === "recent" ? (c: Change) => Math.max(activeTouches.get(c.path) ?? 0, c.mtime_ms ?? 0) : undefined;
    const byGroup = new Map<ChangeGroup, Change[]>(GROUPS.map((g) => [g, []]));
    for (const c of filtered) for (const g of groupsOf(c)) byGroup.get(g)?.push(c);
    return GROUPS.flatMap((g) => {
      const raw = byGroup.get(g) ?? NONE;
      if (raw.length === 0) return [];
      const list = recency ? [...raw].sort((a, b) => recency(b) - recency(a) || a.path.localeCompare(b.path)) : raw;
      return [{ group: g, list, tree: view === "tree" ? buildChangeTree(list, recency) : null }];
    });
  }, [filtered, view, sortOrder, activeTouches]);

  const files = useMemo(
    (): ChangeEntry[] =>
      groups.flatMap((g) => (g.tree ? treeOrder(g.tree) : g.list).map((change) => ({ group: g.group, change }))),
    [groups],
  );

  // the entry under review: the one in the location (even if the filter hides it), else the side bar's first
  const current = useMemo((): ChangeEntry | null => {
    // one path can be two changes (`git rm --cached`: a staged deletion and an untracked file): match the group too
    const change = path
      ? (all.find((c) => c.path === path && group !== null && groupsOf(c).includes(group)) ??
        all.find((c) => c.path === path))
      : undefined;
    if (!change) return files[0] ?? null;
    const shownIn = groupsOf(change);
    return { change, group: group && shownIn.includes(group) ? group : shownIn[0] };
  }, [all, path, group, files]);

  return {
    changes,
    checkpointId,
    checkpoint: checkpointQ.data?.checkpoint ?? null,
    checkpointLoading: checkpointId !== null && checkpointQ.isPending,
    checkpointError: checkpointId !== null ? checkpointQ.error : null,
    all,
    filter,
    statusFilter,
    sortOrder,
    closed,
    closedGroups,
    view,
    groups,
    filtered,
    files,
    current,
  };
}

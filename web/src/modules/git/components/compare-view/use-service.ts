import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, type CompareMode, keys, queries } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { layoutStorage } from "@/lib/state/preferences";
import { isActiveComment, useComments } from "@/modules/changes/comments-store";
import { useReviewedPaths, useStalePaths } from "@/modules/changes/reviewed-store";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { diffStats } from "../../libs";
import { useDetailParams, useGitActions } from "../../navigation";
import { useFileView } from "../../use-file-view";

export function useService() {
  const worktree = useOpenWorktree();
  const actions = useGitActions();
  const navigate = useNavigate();
  const detail = useDetailParams();
  // the base, optional target ref, compare mode, and "committed only" live in the location
  const compare = {
    base: detail.compare,
    target: detail.compareTo,
    mode: detail.compareMode,
    committedOnly: detail.committedOnly,
  };
  const onCompare = (c: { base: string | null; target: string | null; mode: CompareMode; committedOnly: boolean }) =>
    navigate({
      compare: c.base,
      compareTo: c.target,
      compareMode: c.mode === "direct" ? "direct" : null,
      committedOnly: c.committedOnly ? "1" : null,
    });
  const selectedPath = detail.compare && !detail.commit ? detail.detailPath : null;
  const onOpenFile = (base: string, path: string) =>
    navigate({
      compare: base,
      compareTo: compare.target,
      compareMode: compare.mode === "direct" ? "direct" : null,
      detailPath: path,
      commit: null,
      commitTree: null,
      revision: null,
    });
  const repo = useQuery(queries.repo(worktree));
  const base = compare.base ?? repo.data?.default_base ?? null;
  const target = compare.target;
  const mode = compare.mode;
  const withUncommitted = !compare.committedOnly && !target;
  const q = useQuery({
    queryKey: keys.compare(worktree, base ?? "", withUncommitted, target, mode),
    queryFn: () => api.compare(worktree, base!, withUncommitted, target, mode),
    enabled: !!base,
    retry: false,
  });
  const [view, setView] = useFileView();
  const d = q.data;
  const { add, del } = diffStats(d?.files ?? []);
  const suggestions = [repo.data?.default_base].filter((x): x is string => !!x);
  const onBaseChange = (b: string) => onCompare({ ...compare, base: b });
  const onTargetChange = (t: string | null) => onCompare({ ...compare, base, target: t, committedOnly: t !== null });
  const onModeChange = (m: CompareMode) => onCompare({ ...compare, base, mode: m });
  const onSwap = () => {
    if (!base) return;
    if (base === "HEAD" && target) {
      // Swapping `HEAD -> ref` restores `ref -> 工作区 / HEAD` symmetrically
      onCompare({ ...compare, base: target, target: null, committedOnly: false });
      return;
    }
    onCompare({ ...compare, base: target ?? "HEAD", target: base, committedOnly: true });
  };
  const onWithUncommittedChange = (on: boolean) => onCompare({ ...compare, base, committedOnly: !on });

  const reviewedList = useReviewedPaths(worktree);
  const staleList = useStalePaths(worktree);
  const comments = useComments(worktree);
  const reviewed = useMemo(() => new Set(reviewedList), [reviewedList]);
  const stale = useMemo(() => new Set(staleList), [staleList]);
  const commentCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) if (c.path && isActiveComment(c)) m.set(c.path, (m.get(c.path) ?? 0) + 1);
    return m;
  }, [comments]);

  const layout = useDefaultLayout({ id: "git-compare", storage: layoutStorage, onlySaveAfterUserInteractions: true });
  const commitsPanel = useRef<PanelImperativeHandle | null>(null);
  const [commitsCollapsed, setCommitsCollapsed] = useState(false);
  const toggleCommits = () => {
    const p = commitsPanel.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };

  return {
    layout,
    commitsPanel,
    commitsCollapsed,
    setCommitsCollapsed,
    toggleCommits,
    worktree,
    actions,
    selectedPath,
    onOpenFile,
    repoLoading: repo.isLoading,
    base,
    target,
    mode,
    withUncommitted,
    error: q.error,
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
  };
}

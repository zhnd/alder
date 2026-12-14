import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, keys, queries } from "@/api";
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
  // the base and "committed only" are in the location (`compare`, `committedOnly`), with the file open from it (`detailPath`)
  const compare = { base: detail.compare, committedOnly: detail.committedOnly };
  const onCompare = (c: { base: string | null; committedOnly: boolean }) =>
    navigate({ compare: c.base, committedOnly: c.committedOnly ? "1" : null });
  const selectedPath = detail.compare && !detail.commit ? detail.detailPath : null;
  const onOpenFile = (base: string, path: string) => navigate({ compare: base, detailPath: path, commit: null });
  const repo = useQuery(queries.repo(worktree));
  const base = compare.base ?? repo.data?.default_base ?? null;
  const withUncommitted = !compare.committedOnly;
  const q = useQuery({
    queryKey: keys.compare(worktree, base ?? "", withUncommitted),
    queryFn: () => api.compare(worktree, base!, withUncommitted),
    enabled: !!base,
    retry: false,
  });
  const [view, setView] = useFileView();
  const d = q.data;
  const { add, del } = diffStats(d?.files ?? []);
  const suggestions = [repo.data?.default_base].filter((x): x is string => !!x);
  const onBaseChange = (b: string) => onCompare({ ...compare, base: b });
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
    withUncommitted,
    error: q.error,
    d,
    view,
    setView,
    add,
    del,
    suggestions,
    onBaseChange,
    onWithUncommittedChange,
    reviewed,
    stale,
    commentCounts,
  };
}

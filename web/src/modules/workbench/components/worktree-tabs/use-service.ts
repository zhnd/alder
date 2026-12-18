import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { api, queries } from "@/api";
import { useEditor } from "@/lib/editor-links";
import { useTerminal } from "@/lib/terminal-links";
import { useTabStrip } from "@/lib/use-tab-strip";
import { isActiveComment, useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";

import {
  clearBackgroundActivity,
  useBackgroundActivities,
  useBackgroundWorktreeWatches,
} from "../../background-activity";
import { worktreeLabel } from "../../libs";
import { useMissing } from "../../missing-store";
import { useGoTo } from "../../navigation";
import { useProjectEntry } from "../../projects-store";
import { useCloseWorktreeTabs } from "../../use-close-worktree-tabs";
import { useWorktree } from "../../worktree";
import { useWorktreeTabs } from "../../worktree-tabs-store";
import type { WorktreeTabsProps } from "./types";

const NONE: string[] = [];

const baseName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

export function useService({ project }: WorktreeTabsProps) {
  const { worktree } = useWorktree();
  const goTo = useGoTo();
  const open = useWorktreeTabs((s) => s.open[project] ?? NONE);
  const add = useWorktreeTabs((s) => s.add);
  const closeTabs = useCloseWorktreeTabs();
  const missing = useMissing((s) => s.worktrees);
  // fetched when the project shows and when the worktree picker opens; nothing polls
  const entry = useProjectEntry(project);
  const worktrees = useQuery({ ...queries.worktrees(entry?.path ?? ""), enabled: !!entry && !entry.error });
  const changeCount =
    useQuery({
      ...queries.changes(worktree ?? ""),
      enabled: !!worktree && !missing.includes(worktree),
    }).data?.length ?? 0;
  const byPath = new Map(worktrees.data?.filter((w) => !w.bare).map((w) => [w.path, w]));
  // the shown worktree always has a tab, even just after another window closed it
  const paths = worktree && !open.includes(worktree) ? [...open, worktree] : open;
  // zero-cost local awareness across inactive worktree tabs: subscribe only to counts for open tabs
  const commentCounts = useCommentsStore((s) =>
    paths.map((p) => s.byWorktree[p]?.comments.filter(isActiveComment).length ?? 0).join(","),
  );
  const staleCounts = useReviewedStore((s) => paths.map((p) => s.byWorktree[p]?.stale?.length ?? 0).join(","));
  const bgActivities = useBackgroundActivities();
  const commentList = commentCounts ? commentCounts.split(",").map(Number) : [];
  const staleList = staleCounts ? staleCounts.split(",").map(Number) : [];
  // a tab whose worktree is gone stays until closed; it says so when shown
  const tabs = paths.map((path, i) => {
    const info = byPath.get(path) ?? null;
    const isGone = missing.includes(path);
    return {
      path,
      label: info ? worktreeLabel(info) : baseName(path),
      branch: info?.branch ?? null,
      main: info?.is_main ?? false,
      locked: info?.locked ?? false,
      gone: isGone,
      comments: commentList[i] ?? 0,
      stale: staleList[i] ?? 0,
      activity: path === worktree || isGone ? null : (bgActivities[path] ?? null),
    };
  });

  const select = (path: string) => {
    if (path !== worktree) goTo({ project, worktree: path });
  };

  // Lightweight notify-only watch on inactive open worktree tabs (zero git status calls)
  const inactiveTabs = tabs
    .filter((t) => t.path !== worktree && !t.gone)
    .map((t) => ({ path: t.path, label: t.label }));
  useBackgroundWorktreeWatches(inactiveTabs, worktree, select);

  // showing a worktree opens its tab
  useEffect(() => {
    if (worktree) add(project, worktree);
  }, [worktree, add, project]);

  const strip = useTabStrip(worktree);
  const editor = useEditor();
  const terminal = useTerminal();

  const copyPath = (path: string) => {
    void navigator.clipboard
      .writeText(path)
      .then(() => toast.success("已复制工作区路径", { description: path }))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };

  const copyBranch = (branch: string) => {
    void navigator.clipboard
      .writeText(branch)
      .then(() => toast.success("已复制分支名", { description: branch }))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };

  const revealFinder = (path: string) => {
    api.reveal(path, ".").catch((e) => toast.error("无法在 Finder 中显示", { description: e.message }));
  };

  return {
    tabs,
    worktree,
    changeCount,
    strip,
    select,
    editor,
    terminal,
    copyPath,
    copyBranch,
    revealFinder,
    closeTab: (path: string) => {
      clearBackgroundActivity(path);
      closeTabs([path]);
    },
    closeOthers: (path: string) => {
      for (const t of tabs) if (t.path !== path) clearBackgroundActivity(t.path);
      closeTabs([path], true);
    },
  };
}

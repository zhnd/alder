import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { keys, type Worktree } from "@/api";

import { useMissing } from "./missing-store";
import { useGoTo } from "./navigation";
import { useProjectEntry } from "./projects-store";
import { useWorktree } from "./worktree";
import { useWorktreeTabs } from "./worktree-tabs-store";

const NONE: string[] = [];

/**
 * Close worktree tabs of the shown project (`keep` true: every tab but
 * these). When the shown one closes, show its right neighbour, else the
 * left; with no tab left, a healthy worktree or re-check the project.
 */
export function useCloseWorktreeTabs() {
  const qc = useQueryClient();
  const { project, worktree } = useWorktree();
  const goTo = useGoTo();
  const entry = useProjectEntry(project);
  const open = useWorktreeTabs((s) => (project ? (s.open[project] ?? NONE) : NONE));
  const close = useWorktreeTabs((s) => s.close);
  return useCallback(
    (targets: string[], keep = false) => {
      if (!project) return;
      const closing = (path: string) => targets.includes(path) !== keep;
      const missingSet = new Set(useMissing.getState().worktrees);
      // the shown worktree always has a tab, even when another window closed it
      const tabs = worktree && !open.includes(worktree) ? [...open, worktree] : open;
      if (worktree && closing(worktree)) {
        const i = tabs.indexOf(worktree);
        const remaining = tabs.filter((t) => !closing(t) && !missingSet.has(t));
        const cachedWorktrees = entry?.path ? (qc.getQueryData<Worktree[]>(keys.worktrees(entry.path)) ?? []) : [];
        const healthyFallback = cachedWorktrees.find(
          (w) => !w.bare && !w.prunable && !closing(w.path) && !missingSet.has(w.path),
        )?.path;
        const entryFallback =
          entry?.path && !closing(entry.path) && !missingSet.has(entry.path) ? entry.path : undefined;
        const next =
          tabs.slice(i + 1).find((t) => !closing(t) && !missingSet.has(t)) ??
          remaining[remaining.length - 1] ??
          healthyFallback ??
          entryFallback;
        if (next) {
          goTo({ project, worktree: next });
        } else {
          // Main worktree itself is gone: re-check projects so ProjectMissing or another project takes over
          void qc.invalidateQueries({ queryKey: keys.projects });
          goTo(null);
        }
      }
      close(project, targets, keep);
    },
    [qc, project, worktree, open, close, goTo, entry?.path],
  );
}

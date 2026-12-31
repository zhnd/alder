import { useQueryClient } from "@tanstack/react-query";

import { keys } from "@/api";

import { useMissing } from "../../missing-store";
import { useCloseWorktreeTabs } from "../../use-close-worktree-tabs";
import type { WorktreeMissingProps } from "./types";

export function useService({ worktree }: WorktreeMissingProps) {
  const qc = useQueryClient();
  const closeTabs = useCloseWorktreeTabs();
  const retry = () => {
    useMissing.setState((s) => ({ worktrees: s.worktrees.filter((w) => w !== worktree) }));
    void qc.invalidateQueries({ queryKey: keys.projects });
    void qc.invalidateQueries({
      predicate: (q) => q.queryKey.includes(worktree),
    });
  };
  return { close: () => closeTabs([worktree]), retry };
}

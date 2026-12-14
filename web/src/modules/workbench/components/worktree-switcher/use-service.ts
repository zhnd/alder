import { useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, queries } from "@/api";
import { isActiveComment, useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";

import { useProjectEntry } from "../../projects-store";
import { useWorktreeTabs } from "../../worktree-tabs-store";
import type { WorktreeSwitcherProps } from "./types";

const NONE: string[] = [];
const EMPTY_MAP: Record<string, never> = {};

export function useService({ project, worktree, onWorktree }: WorktreeSwitcherProps) {
  const [open, setOpenState] = useState(false);
  const entry = useProjectEntry(project);
  const worktrees = useQuery({ ...queries.worktrees(entry?.path ?? ""), enabled: !!entry && !entry.error });
  // agents add and remove worktrees out of band: read the list again when the picker opens (no polling)
  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (next) worktrees.refetch();
    else setCounting(false);
  };
  const list = worktrees.data?.filter((w) => !w.bare) ?? [];
  const mainPath = list.find((w) => w.is_main)?.path ?? null;

  // open ones in tab order (the shown one always among them), then the rest in git's order
  const tabs = useWorktreeTabs((s) => s.open[project] ?? NONE);
  const openPaths = worktree && !tabs.includes(worktree) ? [...tabs, worktree] : tabs;
  const opened = openPaths.flatMap((path) => list.find((w) => w.path === path) ?? []);
  const others = list.filter((w) => !openPaths.includes(w.path));

  // what the reader left in each worktree, from the browser's own stores (no git call per worktree);
  // only subscribe while the popover is open so comments/reviews do not re-render a closed switcher
  const comments = useCommentsStore((s) => (open ? s.byWorktree : EMPTY_MAP));
  const reviewed = useReviewedStore((s) => (open ? s.byWorktree : EMPTY_MAP));
  const pending = (path: string) => ({
    comments: comments[path]?.comments.filter(isActiveComment).length ?? 0,
    stale: reviewed[path]?.stale?.length ?? 0,
  });

  // Uncommitted files per worktree: a git status each, so only when asked, for
  // this opening of the list, and never kept (other worktrees are not watched,
  // so a kept count would go stale unseen). The browser runs a few at a time.
  const [counting, setCounting] = useState(false);
  const dirty = useQueries({
    queries: list.map((w) => ({
      queryKey: ["worktreeDirty", w.path],
      queryFn: () => api.changes(w.path).then((c) => c.length),
      enabled: counting && !w.prunable,
      staleTime: 0,
      gcTime: 0,
      retry: false,
    })),
  });
  const uncommitted = (path: string): number | "loading" | null => {
    if (!counting) return null;
    const q = dirty[list.findIndex((w) => w.path === path)];
    if (!q || q.isError) return null;
    return q.data ?? "loading";
  };

  const select = (path: string) => {
    onWorktree(path);
    setOpen(false);
  };
  return {
    open,
    setOpen,
    count: list.length,
    opened,
    others,
    mainPath,
    select,
    pending,
    counting,
    countUncommitted: () => setCounting(true),
    uncommitted,
  };
}

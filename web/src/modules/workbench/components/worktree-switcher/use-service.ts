import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, queries } from "@/api";
import { isActiveComment, useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";

import { useBackgroundActivities } from "../../background-activity";
import { usePickerStore } from "../../picker-store";
import { useProjectEntry } from "../../projects-store";
import { useWorktreeTabs } from "../../worktree-tabs-store";
import { sortWorktreesByAttention } from "./libs";
import type { WorktreeSwitcherProps } from "./types";

const NONE: string[] = [];
const EMPTY_MAP: Record<string, never> = {};

export function useService({ project, worktree, onWorktree }: WorktreeSwitcherProps) {
  const open = usePickerStore((s) => s.worktreeOpen);
  const setOpenState = usePickerStore((s) => s.setWorktreeOpen);
  const entry = useProjectEntry(project);
  const worktrees = useQuery({ ...queries.worktrees(entry?.path ?? ""), enabled: !!entry && !entry.error });
  // agents add and remove worktrees out of band: read the list again when the picker opens (no polling)
  const [counting, setCounting] = useState(false);
  const refetchWorktrees = worktrees.refetch;
  useEffect(() => {
    if (open) void refetchWorktrees();
    else setCounting(false);
  }, [open, refetchWorktrees]);
  const setOpen = (next: boolean) => {
    setOpenState(next);
  };
  const list = worktrees.data?.filter((w) => !w.bare) ?? [];
  const mainPath = list.find((w) => w.is_main)?.path ?? null;

  // what the reader left in each worktree, from the browser's own stores (no git call per worktree);
  // only subscribe while the popover is open so comments/reviews do not re-render a closed switcher
  const comments = useCommentsStore((s) => (open ? s.byWorktree : EMPTY_MAP));
  const reviewed = useReviewedStore((s) => (open ? s.byWorktree : EMPTY_MAP));
  const bgActivities = useBackgroundActivities(open);
  const pending = (path: string) => ({
    comments: comments[path]?.comments.filter(isActiveComment).length ?? 0,
    stale: reviewed[path]?.stale?.length ?? 0,
  });

  // open ones in tab order (the shown one always among them), then the rest prioritized by attention
  const tabs = useWorktreeTabs((s) => s.open[project] ?? NONE);
  const openPaths = worktree && !tabs.includes(worktree) ? [...tabs, worktree] : tabs;
  const opened = openPaths.flatMap((path) => list.find((w) => w.path === path) ?? []);
  const others = sortWorktreesByAttention(
    list.filter((w) => !openPaths.includes(w.path)),
    (path) => {
      const p = pending(path);
      return { editing: bgActivities[path]?.state === "editing", stale: p.stale, comments: p.comments };
    },
  );

  // Uncommitted files per worktree: a git status each, so only when asked, for
  // this opening of the list, and never kept (other worktrees are not watched,
  // so a kept count would go stale unseen). The browser runs a few at a time.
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

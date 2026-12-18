import { create } from "zustand";

import { groupKey } from "./libs";
import type { ChangeGroup } from "./types";

export type ChangeStatusFilter = "all" | "unreviewed" | "stale" | "commented";

export type ChangeSortOrder = "path" | "recent";

export type ChangesSidebarTab = "files" | "comments";

type ViewState = {
  /** Which tab the Changes side bar shows: changed files or docked review comments. */
  sidebarTab: ChangesSidebarTab;
  /** Path filter of the side bar. */
  filter: string;
  /** Status filter chip ("all" | "unreviewed" | "stale" | "commented"). */
  statusFilter: ChangeStatusFilter;
  /** File ordering: alphabetical path or most recently modified first. */
  sortOrder: ChangeSortOrder;
  /** Folders closed in the tree, by group and path (`groupKey`). */
  closed: string[];
  /** Groups closed in the side bar. */
  closedGroups: ChangeGroup[];
  /** Generated and lock files whose diff the reader chose to show (they start folded). */
  unfolded: string[];
  /** For a file changed since it was reviewed: show its whole change against HEAD, not only what changed since. */
  wholeChange: boolean;
  /** When a file has both staged and unstaged changes, show combined HEAD→working-tree diff instead of only one part. */
  combinedPart: boolean;
  /** Active turn checkpoint id to diff against instead of HEAD (`null` = normal diff vs HEAD). */
  checkpointId: string | null;
};

const INITIAL: ViewState = {
  sidebarTab: "files",
  filter: "",
  statusFilter: "all",
  sortOrder: "path",
  closed: [],
  closedGroups: [],
  unfolded: [],
  wholeChange: false,
  combinedPart: false,
  checkpointId: null,
};

type ChangesViewStore = {
  byWorktree: Record<string, ViewState>;
  setSidebarTab: (worktree: string, sidebarTab: ChangesSidebarTab) => void;
  setFilter: (worktree: string, filter: string) => void;
  setStatusFilter: (worktree: string, statusFilter: ChangeStatusFilter) => void;
  setSortOrder: (worktree: string, sortOrder: ChangeSortOrder) => void;
  toggleDir: (worktree: string, group: ChangeGroup, path: string) => void;
  toggleGroup: (worktree: string, group: ChangeGroup) => void;
  /** Open the group and the folders that hold a file, so the side bar can show it. */
  reveal: (worktree: string, path: string, group: ChangeGroup) => void;
  unfold: (worktree: string, path: string) => void;
  setWholeChange: (worktree: string, whole: boolean) => void;
  setCombinedPart: (worktree: string, combined: boolean) => void;
  setCheckpointId: (worktree: string, checkpointId: string | null) => void;
};

/**
 * What the Changes side bar shows: its filter, status filter and closed folders, per
 * worktree. A store, not the pane's own state, because the review steps
 * through the same files in the same order (⌥↓ / ⌥↑, "标为已阅"), and the
 * review's own choices (folded generated files, the whole change or only what
 * changed since review). Not saved: a new window starts unfiltered with every
 * folder open.
 */
export const useChangesView = create<ChangesViewStore>()((set, get) => {
  const update = (worktree: string, patch: (v: ViewState) => ViewState | null) => {
    const next = patch(get().byWorktree[worktree] ?? INITIAL);
    if (next) set({ byWorktree: { ...get().byWorktree, [worktree]: next } });
  };
  return {
    byWorktree: {},
    setSidebarTab: (worktree, sidebarTab) =>
      update(worktree, (v) => (v.sidebarTab === sidebarTab ? null : { ...v, sidebarTab })),
    setFilter: (worktree, filter) => update(worktree, (v) => (v.filter === filter ? null : { ...v, filter })),
    setStatusFilter: (worktree, statusFilter) =>
      update(worktree, (v) => (v.statusFilter === statusFilter ? null : { ...v, statusFilter })),
    setSortOrder: (worktree, sortOrder) =>
      update(worktree, (v) => (v.sortOrder === sortOrder ? null : { ...v, sortOrder })),
    toggleDir: (worktree, group, path) => {
      const key = groupKey(group, path);
      update(worktree, (v) => ({
        ...v,
        closed: v.closed.includes(key) ? v.closed.filter((k) => k !== key) : [...v.closed, key],
      }));
    },
    toggleGroup: (worktree, group) =>
      update(worktree, (v) => ({
        ...v,
        closedGroups: v.closedGroups.includes(group)
          ? v.closedGroups.filter((g) => g !== group)
          : [...v.closedGroups, group],
      })),
    unfold: (worktree, path) =>
      update(worktree, (v) => (v.unfolded.includes(path) ? null : { ...v, unfolded: [...v.unfolded, path] })),
    setWholeChange: (worktree, whole) =>
      update(worktree, (v) => (v.wholeChange === whole ? null : { ...v, wholeChange: whole })),
    setCombinedPart: (worktree, combined) =>
      update(worktree, (v) => (v.combinedPart === combined ? null : { ...v, combinedPart: combined })),
    setCheckpointId: (worktree, checkpointId) =>
      update(worktree, (v) => (v.checkpointId === checkpointId ? null : { ...v, checkpointId })),
    reveal: (worktree, path, group) =>
      update(worktree, (v) => {
        const holds = groupKey(group, path);
        const closed = v.closed.filter((dir) => !holds.startsWith(`${dir}/`));
        const closedGroups = v.closedGroups.filter((g) => g !== group);
        return closed.length === v.closed.length && closedGroups.length === v.closedGroups.length
          ? null
          : { ...v, closed, closedGroups };
      }),
  };
});

/** A worktree's side bar view state. */
export function useChangesViewState(worktree: string | null): ViewState {
  return useChangesView((s) => (worktree && s.byWorktree[worktree]) || INITIAL);
}

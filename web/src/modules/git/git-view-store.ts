import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { LogScope } from "@/api";

import { storage } from "@/lib/state/storage";
import { type ByWorktree, migrateByWorktree, patchWorktree } from "@/lib/state/worktrees";

/** Side bar tab of the Git view. */
export type GitSideTab = "repo" | "file";
/** What fills the Git view's main area. */
export type GitMain = "graph" | "compare";

export type GitView = {
  sideTab: GitSideTab;
  main: GitMain;
  graphQuery: string;
  logScope: LogScope;
  /** In the current branch's graph, grey the commits it shares with its base (Tower's Fork Point). Off only when false. */
  forkPoint?: boolean;
  /** Follow first parents only (`git log --first-parent`): merged-in commits fold into their merge. On only when true. */
  firstParent?: boolean;
  /** Include stashes when viewing all refs (`logScope === "all"`). On only when true. */
  includeStashes?: boolean;
};

const INITIAL: GitView = { sideTab: "repo", main: "graph", graphQuery: "", logScope: "current", forkPoint: true };

type GitViewStore = {
  byWorktree: ByWorktree<GitView>;
  update: (worktree: string, patch: Partial<GitView>) => void;
};

/** The Git view of each worktree: side bar tab, main area, commit graph search, scope and fork point. */
export const useGitViewStore = create<GitViewStore>()(
  persist(
    (set, get) => ({
      byWorktree: {},
      // every `set` is a storage write: only call it when something changed
      update: (worktree, patch) => {
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, patch);
        if (byWorktree) set({ byWorktree });
      },
    }),
    { name: "git-view", version: 2, storage, migrate: migrateByWorktree },
  ),
);

/** One field of a worktree's Git view; re-renders only when it changes. */
export const useGitView = <T>(worktree: string | null, pick: (v: GitView) => T): T =>
  useGitViewStore((s) => pick((worktree && s.byWorktree[worktree]) || INITIAL));

export const updateGitView = (worktree: string | null, patch: Partial<GitView>) => {
  if (worktree) useGitViewStore.getState().update(worktree, patch);
};

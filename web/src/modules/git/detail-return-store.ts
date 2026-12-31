import { create } from "zustand";

export type DetailReturnTarget = {
  worktree: string;
  sha: string;
  commitTree: boolean;
};

export type CommitTreeSnapshot = {
  expanded: string[];
  selectedPath: string | null;
  scrollTop: number;
};

const MAX_SNAPSHOTS = 20;
const treeSnapshots = new Map<string, CommitTreeSnapshot>();

const treeKey = (worktree: string, sha: string) => `${worktree}\0${sha}`;

export function saveCommitTreeSnapshot(worktree: string, sha: string, snap: CommitTreeSnapshot): void {
  const k = treeKey(worktree, sha);
  if (treeSnapshots.has(k)) treeSnapshots.delete(k);
  treeSnapshots.set(k, snap);
  if (treeSnapshots.size > MAX_SNAPSHOTS) {
    const oldest = treeSnapshots.keys().next().value;
    if (oldest !== undefined) treeSnapshots.delete(oldest);
  }
}

export function readCommitTreeSnapshot(worktree: string, sha: string): CommitTreeSnapshot | null {
  return treeSnapshots.get(treeKey(worktree, sha)) ?? null;
}

type DetailReturnStore = {
  /** Where closing `RevisionView` should step back to (e.g. CommitView's All Files tree). */
  returnTo: DetailReturnTarget | null;
  setReturnTo: (target: DetailReturnTarget | null) => void;
  consumeReturnTo: (worktree: string) => DetailReturnTarget | null;
};

export const useDetailReturnStore = create<DetailReturnStore>()((set, get) => ({
  returnTo: null,
  setReturnTo: (returnTo) => set({ returnTo }),
  consumeReturnTo: (worktree) => {
    const cur = get().returnTo;
    if (!cur || cur.worktree !== worktree) return null;
    set({ returnTo: null });
    return cur;
  },
}));

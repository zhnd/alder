export type Props = {
  worktree: string;
  path: string;
  /** Optional commit SHA when viewing a historical revision or stepping back through blame. */
  revision?: string | null;
  scroller: HTMLElement | null;
  onBlamePrevious?: (sha: string, path: string, summary: string) => void;
  onHasIgnoreRevs?: (has: boolean) => void;
};

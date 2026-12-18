export type Props = {
  worktree: string;
  sha: string;
  /** Scroll to this file's diff. */
  focusPath: string | null;
  /** Start with the full historical repository tree tab active. */
  initialTree?: boolean;
};

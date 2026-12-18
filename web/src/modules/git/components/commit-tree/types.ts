import type { CommitFile } from "@/api";

export type Props = {
  worktree: string;
  sha: string;
  /** Files modified in this commit, highlighted with their git status letter. */
  changedFiles: CommitFile[];
  onOpenFile: (path: string) => void;
};

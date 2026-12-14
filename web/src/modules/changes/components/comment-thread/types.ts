import type { FileDiffMetadata } from "@pierre/diffs";

export type CommentThreadProps = {
  worktree: string;
  path: string;
  side: "additions" | "deletions";
  /** The line the thread sits under: the last line of its comments' ranges. */
  line: number;
  /** Provided when rendered inside a DiffViewer. */
  fileDiff?: FileDiffMetadata;
  /** Provided when rendered inside a plain source CodeViewer. */
  fileContent?: string;
};

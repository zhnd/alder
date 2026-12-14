import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { ReactNode } from "react";

import type { FileDiff } from "@/api";

/** Where the two sides of a diff come from: the worktree (vs HEAD) or a commit (vs its parent). */
export type DiffSource = {
  queryKey: readonly unknown[];
  load: () => Promise<FileDiff>;
  /**
   * The sides' blob ids, so a changed image can be shown as pictures; `new`
   * null reads the worktree (an uncommitted side). Without it an image from
   * this source shows as bytes.
   */
  images?: { old: string | null; new: string | null };
};

/**
 * Comments on the diff's lines, from the view that owns them (the Changes
 * view's review): drawn under their lines, and a "+" in the gutter adds one.
 */
export type DiffComments = {
  /** The lines comments sit under (the owner draws what belongs there). */
  annotations: DiffLineAnnotation[];
  /** Changes whenever the annotations or what they show do: CodeView redraws an item only when its version changes. */
  signature: string;
  render: (annotation: DiffLineAnnotation, fileDiff: FileDiffMetadata) => ReactNode;
  /** The gutter "+" was clicked (or dragged over lines). */
  onAdd: (range: SelectedLineRange, fileDiff: FileDiffMetadata) => void;
};

export type Props = {
  worktree: string;
  path: string;
  oldPath: string | null;
  /** Defaults to the worktree change against HEAD. */
  source?: DiffSource;
  /** Shown above the path header (e.g. which commit this diff belongs to). */
  banner?: ReactNode;
  /** Placed before the path breadcrumb inside the single-row header. */
  leading?: ReactNode;
  /** Extra action controls placed at the end of the header. */
  actions?: ReactNode;
  /** Shown in a dialog: its change stepper does not take over the main area's keys (the change review's n / p). */
  dialog?: boolean;
  /** Primary top bar of the island (`h-11`), aligning horizontally with the side bar's `PaneHeader`. */
  primary?: boolean;
  /** Changes review mode: show N/P and M shortcut hints and collapse secondary tools into the overflow menu. */
  reviewMode?: boolean;
  modeSwitch?: ReactNode;
  /** Shown in place of the diff (a folded lock file, say); the header and its counts stay. */
  placeholder?: ReactNode;
  /** Line comments; without them the diff takes none. */
  comments?: DiffComments;
  /** Allow in-place editing of the working-tree (new) side of this diff. */
  editable?: boolean;
};

/** One stop per change block, like VS Code's "Go to Next Difference". */
export type ChangeStop = { line: number; side: "additions" | "deletions" };

/** Why a diff has no hunk to draw: only whitespace changed (and it is ignored), an empty file came or went, only the name changed, or the two sides are the same. */
export type Unchanged = "whitespace" | "created" | "removed" | "renamed" | "same";

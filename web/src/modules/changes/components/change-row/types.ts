import type { Change, ChangeKind } from "@/api";

import type { ChangeGroup } from "../../types";

export type ChangeRowProps = {
  menuKey: string;
  change: Change;
  /** The group the row is in, and what that group says changed. */
  group: ChangeGroup;
  kind: ChangeKind;
  depth?: number;
  showDir?: boolean;
  selected: boolean;
  reviewed: boolean;
  /** Reviewed once, changed since. */
  stale: boolean;
  /** Review comments on the file. */
  comments: number;
  touchedAt: number | undefined;
  onOpen: (change: Change, group: ChangeGroup) => void;
  onToggleReviewed: (change: Change) => void;
};

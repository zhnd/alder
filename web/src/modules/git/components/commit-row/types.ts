import type { GraphRow } from "../../graph";
import type { RowActions } from "../../navigation";

export type Props = {
  row: GraphRow;
  xs: number[];
  top: number;
  selected: boolean;
  /** Second commit selected via ⌘/Ctrl/Shift+Click for two-commit comparison. */
  secondarySelected?: boolean;
  /** Shared with the base branch, before the fork point: drawn faint. */
  dim?: boolean;
  /** Where the current branch forked from its base. */
  forkPoint?: boolean;
  onSelect: (sha: string, multi: boolean) => void;
  actions: RowActions;
};

import type { FileHistoryEntry } from "@/api";

export type Props = {
  worktree: string;
  sha: string;
  path: string;
  /** Render inline inside `/git`'s File History view (no dialog chrome or duplicate left history sidebar). */
  inline?: boolean;
  /** History entries supplied by the parent in `inline` mode for `⌥↑` / `⌥↓` stepping. */
  inlineEntries?: readonly FileHistoryEntry[];
  /** Called in `inline` mode when stepping to another commit in the file's history. */
  onSelectCommit?: (sha: string, path: string) => void;
};

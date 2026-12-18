import type { FileHistoryEntry } from "@/api";

export type HistoryStepState = {
  index: number;
  total: number;
  /** Newer commit (`index - 1`), or `null` at the top of history. */
  newer: FileHistoryEntry | null;
  /** Older commit (`index + 1`), or `null` at the end of loaded history. */
  older: FileHistoryEntry | null;
};

/**
 * Pick the active history entry for a file: matches `selectedSha` if loaded,
 * otherwise falls back to the newest entry (`entries[0]`).
 */
export function resolveSelectedHistoryEntry(
  entries: readonly FileHistoryEntry[],
  selectedSha: string | null,
): { entry: FileHistoryEntry; index: number } | null {
  if (entries.length === 0) return null;
  if (selectedSha) {
    const idx = entries.findIndex((e) => e.sha === selectedSha);
    if (idx >= 0) return { entry: entries[idx], index: idx };
  }
  return { entry: entries[0], index: 0 };
}

/** Resolve previous (newer) and next (older) history entries around `currentSha`. */
export function getHistoryStepState(entries: readonly FileHistoryEntry[], currentSha: string | null): HistoryStepState {
  const total = entries.length;
  if (!currentSha || total === 0) {
    return { index: -1, total, newer: null, older: null };
  }
  const index = entries.findIndex((e) => e.sha === currentSha);
  if (index < 0) {
    return { index: -1, total, newer: null, older: null };
  }
  return {
    index,
    total,
    newer: index > 0 ? entries[index - 1] : null,
    older: index + 1 < total ? entries[index + 1] : null,
  };
}

/** Step from `currentSha` by `delta` (`-1` = newer commit, `1` = older commit). */
export function stepHistoryEntry(
  entries: readonly FileHistoryEntry[],
  currentSha: string | null,
  delta: -1 | 1,
): FileHistoryEntry | null {
  const state = getHistoryStepState(entries, currentSha);
  return delta === -1 ? state.newer : state.older;
}

/** Resolve which worktree file path and optional line a `CommitFileDiff` history panel should track. */
export function resolveCommitHistoryScope(
  context: { historyPath: string; line: number | null } | null,
  detailPath: string,
): { historyPath: string; focusLine: number | null } {
  if (context?.historyPath) {
    return { historyPath: context.historyPath, focusLine: context.line };
  }
  return { historyPath: detailPath, focusLine: null };
}

import { useCallback, useMemo } from "react";

import { resolveSelectedHistoryEntry } from "../../file-history-libs";
import { updateGitView } from "../../git-view-store";
import { useFileHistorySelection, useLineRange } from "../../navigation";
import { useFileHistoryEntries } from "../../use-file-history";
import type { Props } from "./types";

export function useService({ worktree, path }: Props) {
  const lineRange = useLineRange((s) => s.range);
  const range = lineRange?.path === path ? lineRange : null;
  const { entries, loaded, error } = useFileHistoryEntries(worktree, path, range);
  const selection = useFileHistorySelection((s) => s.selection);
  const selectedSha = selection?.worktree === worktree && selection.filePath === path ? selection.sha : null;
  const selected = useMemo(() => resolveSelectedHistoryEntry(entries, selectedSha), [entries, selectedSha]);

  const onSelectCommit = useCallback(
    (sha: string, entryPath: string) => {
      useFileHistorySelection.getState().set({ worktree, filePath: path, sha, entryPath });
    },
    [worktree, path],
  );

  const backToGraph = useCallback(() => {
    updateGitView(worktree, { sideTab: "repo", main: "graph" });
  }, [worktree]);

  return { entries, loaded, error, range, selected, onSelectCommit, backToGraph };
}

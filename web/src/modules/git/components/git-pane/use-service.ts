import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { queries } from "@/api";
import { useFileParams } from "@/modules/files/navigation";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { resolveSelectedHistoryEntry } from "../../file-history-libs";
import { type GitSideTab, updateGitView, useGitView } from "../../git-view-store";
import { useFileHistorySelection, useLineRange, useOpenRevision } from "../../navigation";
import { useFileHistoryEntries } from "../../use-file-history";

export function useService() {
  const worktree = useOpenWorktree();
  // the file open in the editor, for the file history tab
  const path = useFileParams().path;
  const upstream = useQuery(queries.repo(worktree)).data?.upstream ?? null;
  const lineRange = useLineRange((s) => s.range);
  const setLineRange = useLineRange((s) => s.set);
  const onOpenRevision = useOpenRevision();
  // the side bar tab is kept per worktree
  const tab = useGitView(worktree, (s) => s.sideTab);
  const onTabChange = (v: string) => v && updateGitView(worktree, { sideTab: v as GitSideTab });
  const range = lineRange?.path === path ? lineRange : null;

  const { entries } = useFileHistoryEntries(worktree, path ?? "", range, tab === "file" && !!path);
  const selection = useFileHistorySelection((s) => s.selection);
  const selectedSha = selection?.worktree === worktree && selection.filePath === path ? selection.sha : null;
  const selectedCommit = useMemo(
    () => resolveSelectedHistoryEntry(entries, selectedSha)?.entry.sha ?? null,
    [entries, selectedSha],
  );

  const onOpenFile = useCallback(
    (sha: string, entryPath: string) => {
      if (!path) return;
      useFileHistorySelection.getState().set({ worktree, filePath: path, sha, entryPath });
    },
    [worktree, path],
  );

  const historyKey = `${worktree}:${path}:${range ? `${range.start}-${range.end}` : ""}`;
  const onClearRange = () => setLineRange(null);
  return {
    worktree,
    path,
    selectedCommit,
    upstream,
    onOpenFile,
    onOpenRevision,
    tab,
    onTabChange,
    range,
    historyKey,
    onClearRange,
  };
}

import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo } from "react";

import { api, keys } from "@/api";
import type { FileSource } from "@/modules/files/components/code-viewer";
import { useOpenFile } from "@/modules/files/navigation";

import { useDetailReturnStore } from "../../detail-return-store";
import { useCloseDetail, useOpenCommit, useOpenCommitTree, useOpenRevision } from "../../navigation";
import type { Props } from "./types";

export function useService({ worktree, revision, path }: Props) {
  const onOpenRevision = useOpenRevision();
  const openCommit = useOpenCommit();
  const openCommitTree = useOpenCommitTree();
  const onOpenCommitFile = (sha: string, p: string) => openCommit(sha, p);
  const onOpenCommit = (sha: string) => openCommit(sha);
  const openFile = useOpenFile();
  const onOpenCurrent = () => openFile(path);
  const closeDetail = useCloseDetail();
  const returnTo = useDetailReturnStore((s) => s.returnTo);
  const canReturnToTree = !!returnTo && returnTo.worktree === worktree && returnTo.commitTree;
  const onBackToTree = () => {
    const ret = useDetailReturnStore.getState().consumeReturnTo(worktree);
    if (ret?.commitTree) openCommitTree(ret.sha);
    else if (ret) openCommit(ret.sha);
    else closeDetail();
  };
  const onClose = () => {
    if (canReturnToTree) onBackToTree();
    else closeDetail();
  };
  const detail = useQuery({
    queryKey: keys.commit(worktree, revision),
    queryFn: () => api.commit(worktree, revision),
  });
  // neighbours come from the file's history (newest first)
  const history = useQuery({
    queryKey: [...keys.fileHistory(worktree, path), "revnav"],
    queryFn: () => api.fileHistory(worktree, path, 0),
    staleTime: 60_000,
  });
  const entries = history.data?.entries ?? [];
  const at = entries.findIndex((e) => e.sha.startsWith(revision) || revision.startsWith(e.sha.slice(0, 7)));
  const older = at >= 0 ? entries[at + 1] : undefined;
  const newer = at > 0 ? entries[at - 1] : undefined;
  const changedInCommit = detail.data ? detail.data.files.some((f) => f.path === path) : true;

  // ⌥↑ / ⌥↓ steps newer / older revisions (matching CommitFileDiff)
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const target = e.composedPath()[0] ?? e.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null)
    ) {
      return;
    }
    if (e.key === "ArrowUp" && newer) {
      e.preventDefault();
      onOpenRevision(newer.sha, newer.path);
    } else if (e.key === "ArrowDown" && older) {
      e.preventDefault();
      onOpenRevision(older.sha, older.path);
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const source = useMemo(
    (): FileSource => ({
      queryKey: keys.show(worktree, revision, path),
      load: () => api.show(worktree, revision, path),
    }),
    [worktree, revision, path],
  );

  return {
    onOpenRevision,
    onOpenCommit,
    onOpenCommitFile,
    onOpenCurrent,
    onClose,
    canReturnToTree,
    onBackToTree,
    detail,
    changedInCommit,
    more: !!history.data?.more,
    entries,
    at,
    older,
    newer,
    source,
  };
}

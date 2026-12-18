import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, keys } from "@/api";
import { hasModalDialog } from "@/lib/dialog";
import { useNavigate } from "@/lib/state/location";
import { layoutStorage } from "@/lib/state/preferences";
import { useOpenFileComment, useReviewComments } from "@/modules/changes/use-review-comments";
import type { DiffComments, DiffSource } from "@/modules/files/components/diff-viewer";

import { NULL_OID } from "../../constants";
import { getHistoryStepState, resolveCommitHistoryScope, stepHistoryEntry } from "../../file-history-libs";
import { blobId } from "../../libs";
import { useCloseDetail, useCommitHistoryContext, useOpenCommit, useOpenRevision } from "../../navigation";
import { useFileHistoryEntries } from "../../use-file-history";
import type { Props } from "./types";

const NO_OUTDATED: never[] = [];

export type HistoryScope = "file" | "line";

export function useService({ worktree, sha, path, inline, inlineEntries, onSelectCommit }: Props) {
  const navigate = useNavigate();
  const openCommit = useOpenCommit();
  const onOpenCommit = (other: string) => openCommit(other);
  const onOpenRevision = useOpenRevision();
  const onClose = useCloseDetail();
  const qc = useQueryClient();

  const historyContext = useCommitHistoryContext((s) => s.context);
  const { historyPath, focusLine } = resolveCommitHistoryScope(historyContext, path);
  const [historyScope, setHistoryScope] = useState<HistoryScope>("file");

  // Reset scope back to full file when line context disappears or switches to another file
  const [scopeKey, setScopeKey] = useState(`${historyPath}:${focusLine ?? ""}`);
  const nextScopeKey = `${historyPath}:${focusLine ?? ""}`;
  if (scopeKey !== nextScopeKey) {
    setScopeKey(nextScopeKey);
    if (historyScope !== "file") setHistoryScope("file");
  }

  const historyRange =
    !inline && historyScope === "line" && focusLine !== null ? { start: focusLine, end: focusLine } : null;

  const dialogHistory = useFileHistoryEntries(worktree, historyPath, historyRange, !inline);
  const entries = inline ? (inlineEntries ?? []) : dialogHistory.entries;
  const historyStep = useMemo(() => getHistoryStepState(entries, sha), [entries, sha]);

  const onSelectHistory = useCallback(
    (nextSha: string, nextPath: string) => {
      if (inline) {
        onSelectCommit?.(nextSha, nextPath);
      } else {
        navigate({ commit: nextSha, detailPath: nextPath });
      }
    },
    [inline, onSelectCommit, navigate],
  );

  // Stepping across other files in the same commit updates the history sidebar to follow that file
  const onOpenSiblingFile = useCallback(
    (otherSha: string, otherPath: string) => {
      useCommitHistoryContext.getState().set({ historyPath: otherPath, line: null });
      navigate({ commit: otherSha, detailPath: otherPath });
    },
    [navigate],
  );

  const detail = useQuery({
    queryKey: keys.commit(worktree, sha),
    queryFn: () => api.commit(worktree, sha),
  });
  const files = detail.data?.files ?? [];
  const index = files.findIndex((f) => f.path === path);
  const file = index >= 0 ? files[index] : undefined;

  const source = useMemo(
    (): DiffSource => ({
      queryKey: ["commitFileDiff", worktree, sha, path],
      load: async () => {
        const d = await qc.fetchQuery({
          queryKey: keys.commit(worktree, sha),
          queryFn: () => api.commit(worktree, sha),
        });
        const f = d.files.find((x) => x.path === path);
        if (!f) throw new Error("这个提交没有改动这个文件");
        // an all-zero id is a side that does not exist
        const side = (oid: string) => (NULL_OID.test(oid) ? null : oid);
        return api.blobDiff(worktree, path, f.old_path, { old: side(f.old_oid), new: side(f.new_oid) });
      },
      // an all-zero id is a side that does not exist, or (compared with uncommitted changes) the worktree
      images: file && { old: blobId(file.old_oid), new: blobId(file.new_oid) },
    }),
    [qc, worktree, sha, path, file],
  );

  const stepFile = (d: 1 | -1) => {
    const next = files[index + d];
    if (next) onOpenSiblingFile(sha, next.path);
  };

  const stepHistory = (d: 1 | -1) => {
    const next = stepHistoryEntry(entries, sha, d);
    if (next) onSelectHistory(next.sha, next.path);
  };

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (inline && hasModalDialog()) return;
    const target = e.composedPath()[0] ?? e.target;
    const typing =
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null);
    if (typing) return;
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      if (entries.length > 1) {
        e.preventDefault();
        stepHistory(e.key === "ArrowDown" ? 1 : -1);
      } else if (!inline && files.length > 1) {
        e.preventDefault();
        stepFile(e.key === "ArrowDown" ? 1 : -1);
      }
      return;
    }
    if (inline || e.altKey || e.metaKey || e.ctrlKey || e.repeat) return;
    if (e.key === "]") {
      e.preventDefault();
      stepFile(1);
    } else if (e.key === "[") {
      e.preventDefault();
      stepFile(-1);
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const layout = useDefaultLayout({
    id: "file-history-dialog",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  const historyPanel = useRef<PanelImperativeHandle | null>(null);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const toggleHistory = () => {
    const p = historyPanel.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };

  const openFileComment = useOpenFileComment(worktree);
  const review = useReviewComments(worktree, path, NO_OUTDATED);
  const comments = useMemo(
    (): Omit<DiffComments, "render"> | undefined =>
      file && file.status !== "D"
        ? {
            annotations: review.annotations.filter((a) => a.side === "additions"),
            signature: `commit:${sha}:${review.signature}`,
            onAdd: (range, fileDiff) => {
              if ((range.side ?? "additions") === "additions") review.onAdd(range, fileDiff);
            },
          }
        : undefined,
    [file, sha, review],
  );

  const onHistoryScopeChange = (v: string) => {
    if (v === "file" || v === "line") setHistoryScope(v);
  };

  return {
    onOpenCommit,
    onOpenRevision,
    onClose,
    detail,
    files,
    index,
    file,
    source,
    stepFile,
    stepHistory,
    historyStep,
    historyPath,
    focusLine,
    historyScope,
    onHistoryScopeChange,
    historyRange,
    historyCount: dialogHistory.loaded ? dialogHistory.entries.length : null,
    onSelectHistory,
    layout,
    historyPanel,
    historyCollapsed,
    setHistoryCollapsed,
    toggleHistory,
    comments,
    onAddFileComment: () => openFileComment(path),
  };
}

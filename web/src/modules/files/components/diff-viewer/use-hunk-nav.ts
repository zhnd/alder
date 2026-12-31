import type { FileDiffMetadata } from "@pierre/diffs";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { ApiError, api, type FileDiff, keys } from "@/api";
import type { ViewportDiffHandle } from "@/components/code-surface/viewport-diff";
import { hasModalDialog } from "@/lib/dialog";

import { useDiffNav } from "../../diff-nav-store";
import { applyHunkUndo, useFileHunkUndos, useHunkUndoStore } from "../../hunk-undo-store";
import type { ViewerHandle } from "../../viewer";
import { extractBlockSide, formatBlockPatch, revertBlock } from "./libs";
import type { ChangeStop } from "./types";

type Params = {
  worktree: string;
  path: string;
  oldPath: string | null | undefined;
  dialog: boolean | undefined;
  fluid: boolean;
  fileDiff: FileDiffMetadata | undefined;
  stops: ChangeStop[];
  diffData: FileDiff | undefined;
  ignoreWhitespace: boolean;
  placeholder: boolean;
  canEdit: boolean;
  isEditing: boolean;
  dirty: boolean;
  newDiskText: string | null;
  diffHandle: RefObject<ViewportDiffHandle | null>;
  editorHandle: RefObject<ViewerHandle | null>;
};

/**
 * Change block navigation (F7 / ⇧F7, n / p, comment jumps) and single-hunk
 * revert with optimistic conflict checking and toast undo.
 */
export function useHunkNav({
  worktree,
  path,
  oldPath,
  dialog,
  fluid,
  fileDiff,
  stops,
  diffData,
  ignoreWhitespace,
  placeholder,
  canEdit,
  isEditing,
  dirty,
  newDiskText,
  diffHandle,
  editorHandle,
}: Params) {
  const qc = useQueryClient();

  // Back to "no change selected" when the diff changes (adjust state while rendering, not in an effect).
  const [at, setAt] = useState(-1);
  const [atFor, setAtFor] = useState(fileDiff);
  if (atFor !== fileDiff) {
    setAtFor(fileDiff);
    setAt(-1);
  }

  // The fluid layout has its own columns: it scrolls to the target it is asked for.
  const [fluidTarget, setFluidTarget] = useState<{ index: number; seq: number } | null>(null);
  const [fluidLineTarget, setFluidLineTarget] = useState<{
    line: number;
    side: "additions" | "deletions";
    seq: number;
  } | null>(null);
  const [targetFor, setTargetFor] = useState(`${worktree}\n${path}`);
  if (targetFor !== `${worktree}\n${path}`) {
    setTargetFor(`${worktree}\n${path}`);
    setFluidTarget(null);
    setFluidLineTarget(null);
  }

  const go = useCallback(
    (dir: 1 | -1) => {
      if (!stops.length) return;
      const next = at < 0 ? (dir === 1 ? 0 : stops.length - 1) : (at + dir + stops.length) % stops.length;
      setAt(next);
      if (fluid) {
        setFluidTarget((t) => ({ index: next, seq: (t?.seq ?? 0) + 1 }));
        return;
      }
      const s = stops[next];
      if (isEditing) {
        editorHandle.current?.scrollTo({ type: "line", id: path, lineNumber: s.line, side: s.side, align: "center" });
        editorHandle.current?.setSelectedLines({ id: path, range: { start: s.line, end: s.line, side: s.side } });
      } else {
        diffHandle.current?.scrollToLine(s.line, s.side, "center");
        diffHandle.current?.setSelectedLines({ start: s.line, end: s.line, side: s.side, endSide: s.side });
      }
    },
    [stops, at, path, fluid, isEditing, diffHandle, editorHandle],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey) return;
      // Background DiffViewer must not step while a modal dialog (e.g. GitDetailDialog) is on top
      if (!dialog && hasModalDialog()) return;
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, go]);

  // In the main area, ChangeReview's n / p step through this diff and "open file" keeps the current changed line.
  const activeLine = stops[Math.max(at, 0)]?.line ?? null;
  useEffect(() => {
    if (dialog) return;
    const { setGo, clearGo, setCurrentLine } = useDiffNav.getState();
    setGo(go);
    setCurrentLine(activeLine);
    return () => {
      clearGo(go);
      setCurrentLine(null);
    };
  }, [dialog, go, activeLine]);

  // Respond to explicit line jumps (e.g. clicking a review comment in CommentsPanel).
  const jumpTarget = useDiffNav((s) => s.jumpTarget);
  useEffect(() => {
    if (dialog || !jumpTarget || jumpTarget.path !== path || !fileDiff) return;
    const { line, side, seq } = jumpTarget;
    useDiffNav.getState().clearJump(seq);
    if (fluid) {
      setFluidLineTarget({ line, side, seq });
      return;
    }
    requestAnimationFrame(() => {
      if (isEditing) {
        editorHandle.current?.scrollTo({ type: "line", id: path, lineNumber: line, side, align: "center" });
        editorHandle.current?.setSelectedLines({ id: path, range: { start: line, end: line, side } });
      } else {
        diffHandle.current?.scrollToLine(line, side, "center");
        diffHandle.current?.setSelectedLines({ start: line, end: line, side, endSide: side });
      }
    });
  }, [dialog, jumpTarget, path, fileDiff, fluid, isEditing, diffHandle, editorHandle]);

  const activeBlocks = useMemo(() => {
    const ch = diffData?.changes;
    if (!ch || placeholder) return [];
    return (ignoreWhitespace ? ch.ignoring_whitespace : null) ?? ch.exact;
  }, [diffData, ignoreWhitespace, placeholder]);

  const oldSide = diffData?.old ?? null;
  const oldText = oldSide === null ? "" : oldSide.kind === "text" && !oldSide.lossy ? oldSide.content : null;
  const newSideText = diffData?.new === null ? "" : diffData?.new?.kind === "text" ? diffData.new.content : newDiskText;
  const canCopyHunk = oldText !== null && newSideText !== null && activeBlocks.length > 0;
  const copyCurrentHunk = useCallback(
    async (mode: "patch" | "old" | "new") => {
      if (!canCopyHunk || oldText === null || newSideText === null) return;
      const idx = at < 0 ? 0 : Math.min(at, activeBlocks.length - 1);
      const block = activeBlocks[idx];
      if (!block) return;
      const text =
        mode === "patch"
          ? formatBlockPatch(path, oldPath, oldText, newSideText, block)
          : mode === "old"
            ? extractBlockSide(oldText, block[0], block[1])
            : extractBlockSide(newSideText, block[2], block[3]);
      if (!text) {
        toast.info(mode === "old" ? "此处改动没有旧代码" : "此处改动没有新代码");
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        const label = mode === "patch" ? "改动 Patch" : mode === "old" ? "旧代码" : "新代码";
        toast.success(`已复制第 ${idx + 1} 处${label}`);
      } catch (err) {
        toast.error("无法写入剪贴板", { description: err instanceof Error ? err.message : String(err) });
      }
    },
    [canCopyHunk, oldText, newSideText, at, activeBlocks, path, oldPath],
  );
  const canRevertHunk =
    canEdit &&
    !isEditing &&
    !dirty &&
    oldText !== null &&
    newDiskText !== null &&
    activeBlocks.length > 0 &&
    activeBlocks.length === stops.length;
  const [reverting, setReverting] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const undoStack = useFileHunkUndos(worktree, path);
  const lastUndo = undoStack.at(-1) ?? null;

  const refreshFile = useCallback(() => {
    qc.invalidateQueries({ queryKey: keys.file(worktree, path) });
    qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
    qc.invalidateQueries({ queryKey: keys.lineChanges(worktree, path) });
    qc.invalidateQueries({ queryKey: keys.changes(worktree) });
    qc.invalidateQueries({ queryKey: ["diff", worktree, path] });
    qc.invalidateQueries({ queryKey: ["blame", worktree, path] });
  }, [qc, worktree, path]);

  const undoEntry = useCallback(
    async (entry: NonNullable<typeof lastUndo>) => {
      if (undoing) return;
      setUndoing(true);
      try {
        const res = await applyHunkUndo(worktree, path, entry);
        refreshFile();
        if (res.status === "ok") {
          toast.success(`已撤销「${entry.label}」的还原`);
        } else if (res.status === "conflict") {
          toast.error("文件在还原后已被修改（如 Agent 并行编辑），无法安全撤销");
        } else {
          toast.error("无法撤销还原", { description: res.message });
        }
      } finally {
        setUndoing(false);
      }
    },
    [undoing, worktree, path, refreshFile],
  );

  const undoLastRevert = useCallback(async () => {
    if (!lastUndo) return;
    await undoEntry(lastUndo);
  }, [lastUndo, undoEntry]);

  const revertCurrentHunk = useCallback(async () => {
    if (!canRevertHunk || reverting || oldText === null || newDiskText === null) return;
    const idx = at < 0 ? 0 : Math.min(at, activeBlocks.length - 1);
    const block = activeBlocks[idx];
    if (!block) return;
    const before = newDiskText;
    const after = revertBlock(oldText, before, block);
    if (after === before) return;
    setReverting(true);
    try {
      await api.writeFile(worktree, path, after, before);
      const label = `第 ${idx + 1} 处改动`;
      const entry = useHunkUndoStore.getState().push(worktree, path, { label, before, after });
      refreshFile();
      toast.success(`已还原${label}`, {
        description: "通知消失后仍可在顶栏点「撤销还原」",
        action: {
          label: "撤销",
          onClick: () => void undoEntry(entry),
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "file_changed") {
        toast.error("文件已在磁盘上被修改，未执行还原");
        qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      } else {
        toast.error("还原改动块失败", { description: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setReverting(false);
    }
  }, [canRevertHunk, reverting, oldText, newDiskText, at, activeBlocks, worktree, path, qc, refreshFile, undoEntry]);

  return {
    at,
    go,
    fluidTarget,
    fluidLineTarget,
    canCopyHunk,
    copyCurrentHunk: (mode: "patch" | "old" | "new") => void copyCurrentHunk(mode),
    canRevertHunk,
    reverting,
    revertCurrentHunk: () => void revertCurrentHunk(),
    undoCount: undoStack.length,
    lastUndoLabel: lastUndo?.label ?? null,
    undoing,
    undoLastRevert: () => void undoLastRevert(),
  };
}

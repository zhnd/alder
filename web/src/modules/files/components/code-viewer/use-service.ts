import type { SelectedLineRange } from "@pierre/diffs/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api, type FileContent, keys, queries } from "@/api";
import type { ViewportCodeHandle } from "@/components/code-surface/viewport-code";
import { hasModalDialog } from "@/lib/dialog";
import { codeOptions, useCodeThemeType } from "@/lib/highlight";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { useOpenFileComment, useSourceComments } from "@/modules/changes/use-review-comments";
import { useIsGit } from "@/modules/workbench/worktree";

import { useFindReferences, useGoToDefinition } from "../../definition";
import { applyHunkUndo, useFileHunkUndos } from "../../hunk-undo-store";
import { unrenderable } from "../../libs";
import { useJumpSeqStore, useOpenDiff } from "../../navigation";
import { readScrollPos, saveScrollPos, scrollKey } from "../../scroll-memory";
import { useFindShortcut, type ViewerHandle } from "../../viewer";
import type { GutterDiffPopupState } from "../gutter-diff-popover/types";
import type { LineBlameHandle, LineBlameTarget } from "../line-blame-overlay";
import { buildEditSurfaceCss, findBlockAtLine, gutterDiffCss, gutterDiffMap, gutterDiffStops } from "./libs";
import type { BlameStep, Props } from "./types";
import { useEditing } from "./use-editing";

export function useService({ worktree, path, revision = null, lines = null, onSelectLines, source }: Props) {
  const handle = useRef<ViewerHandle | null>(null);
  const viewportHandle = useRef<ViewportCodeHandle | null>(null);
  const blameRef = useRef<LineBlameHandle | null>(null);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const git = useIsGit();
  const blame = usePreferences((s) => s.blame);
  const blameIgnoreRevs = usePreferences((s) => s.blameIgnoreRevs);
  const toggleBlameIgnoreRevs = usePreferences((s) => s.toggleBlameIgnoreRevs);
  const wrap = usePreferences((s) => s.wrap);

  // Iterative "Annotate Previous Revision" stack; resets whenever the base file/revision changes.
  const baseKey = `${worktree}\0${path}\0${revision ?? ""}`;
  const [blameStack, setBlameStack] = useState<BlameStep[]>([]);
  const [hasIgnoreRevs, setHasIgnoreRevs] = useState(false);
  const [stackFor, setStackFor] = useState(baseKey);
  if (stackFor !== baseKey) {
    setStackFor(baseKey);
    if (blameStack.length > 0) setBlameStack([]);
    if (hasIgnoreRevs) setHasIgnoreRevs(false);
  }

  const activeStep = blameStack.at(-1) ?? null;
  const effectivePath = activeStep ? activeStep.path : path;
  const effectiveRevision = activeStep ? activeStep.sha : revision;
  const effectiveSource = activeStep
    ? {
        queryKey: keys.show(worktree, activeStep.sha, activeStep.path),
        load: () => api.show(worktree, activeStep.sha, activeStep.path),
      }
    : source;

  const canBlame = git && (!source || !!revision || blameStack.length > 0);
  const blameOn = (blame || blameStack.length > 0) && canBlame;
  const lineBlameOn = canBlame && !blameOn;

  const pushBlamePrevious = useCallback((sha: string, prevPath: string, summary: string) => {
    setBlameStack((prev) => [...prev, { sha, path: prevPath, summary }]);
  }, []);
  const popBlameStep = useCallback(() => {
    setBlameStack((prev) => prev.slice(0, -1));
  }, []);
  const jumpBlameStack = useCallback((index: number) => {
    setBlameStack((prev) => (index < 0 ? [] : prev.slice(0, index + 1)));
  }, []);

  const [viewportScroller, setViewportScroller] = useState<HTMLDivElement | null>(null);
  const [editScroller, setEditScroller] = useState<HTMLDivElement | null>(null);
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);
  const onLineEnter = useCallback((target: LineBlameTarget) => {
    blameRef.current?.enter(target);
  }, []);
  const onLineLeave = useCallback(() => {
    blameRef.current?.leave();
  }, []);
  const q = useQuery({
    queryKey: effectiveSource?.queryKey ?? keys.file(worktree, effectivePath),
    queryFn: (): Promise<FileContent | null> =>
      effectiveSource ? effectiveSource.load() : api.file(worktree, effectivePath),
    gcTime: 20_000,
  });

  // Git gutter diff indicators for working-tree files that have changes against HEAD;
  // fetch only the changed line ranges (not both full file texts) to avoid duplicating megabytes in memory.
  const changesQ = useQuery({ ...queries.changes(worktree), enabled: !effectiveSource && git });
  const fileChange =
    !effectiveSource && git ? changesQ.data?.find((c) => c.path === path && c.kind !== "deleted") : undefined;
  const lineChangesQ = useQuery({
    queryKey: keys.lineChanges(worktree, path),
    queryFn: () => api.lineChanges(worktree, path, fileChange?.old_path ?? null),
    enabled: !!fileChange,
  });
  const gutterBlocks = !effectiveSource ? lineChangesQ.data?.exact : undefined;
  const gutterCss = useMemo(() => gutterDiffCss(gutterBlocks), [gutterBlocks]);
  const gutterDiff = useMemo(() => gutterDiffMap(gutterBlocks), [gutterBlocks]);
  const diffStops = useMemo(() => gutterDiffStops(gutterBlocks), [gutterBlocks]);
  const stopIdx = useRef(-1);
  const openDiff = useOpenDiff();
  const [gutterPopup, setGutterPopup] = useState<GutterDiffPopupState | null>(null);
  const popupKey = `${baseKey}\0${effectiveRevision ?? ""}`;
  const [popupFor, setPopupFor] = useState(popupKey);
  if (popupFor !== popupKey) {
    setPopupFor(popupKey);
    if (gutterPopup !== null) setGutterPopup(null);
  }
  const onGutterDiffClick = useCallback(
    (lineNumber: number, anchorTop: number) => {
      const idx = findBlockAtLine(gutterBlocks, lineNumber);
      if (idx < 0) return;
      setGutterPopup((cur) => (cur && cur.blockIndex === idx ? null : { blockIndex: idx, anchorTop }));
    },
    [gutterBlocks],
  );
  const onStepGutterPopup = useCallback(
    (nextIndex: number) => {
      setGutterPopup((cur) => (cur ? { ...cur, blockIndex: nextIndex } : null));
      const lineNumber = diffStops[nextIndex];
      if (lineNumber) viewportHandle.current?.scrollToLine(lineNumber, "center");
    },
    [diffStops],
  );
  const onOpenFullDiffFromPopup = useCallback(() => {
    setGutterPopup(null);
    openDiff(path, fileChange?.old_path ?? null);
  }, [openDiff, path, fileChange?.old_path]);
  const closeGutterPopup = useCallback(() => setGutterPopup(null), []);

  const fileContent = q.data?.kind === "text" ? q.data.content : null;
  const canComment = !effectiveSource && fileContent !== null;
  const sourceComments = useSourceComments(worktree, path, canComment ? fileContent : null);
  const openFileComment = useOpenFileComment(worktree);
  const annotatedLines = useMemo(
    () => new Set((canComment ? sourceComments.annotations : []).map((a) => a.lineNumber)),
    [canComment, sourceComments.annotations],
  );

  // Keep previous file's complete display snapshot during brief loads so switching to an unopened
  // file never collapses the gutter width, drops git bars, or tears down ViewportTokenizer.
  const [renderedContent, setRenderedContent] = useState<{
    code: string;
    path: string;
    canComment: boolean;
    gutterDiff: typeof gutterDiff;
    annotatedLines: ReadonlySet<number>;
    selectedLines: typeof lines;
  } | null>(null);
  if (
    fileContent !== null &&
    (renderedContent?.code !== fileContent ||
      renderedContent?.path !== effectivePath ||
      renderedContent?.gutterDiff !== gutterDiff ||
      renderedContent?.annotatedLines !== annotatedLines ||
      renderedContent?.selectedLines?.start !== lines?.start ||
      renderedContent?.selectedLines?.end !== lines?.end)
  ) {
    setRenderedContent({
      code: fileContent,
      path: effectivePath,
      canComment,
      gutterDiff,
      annotatedLines,
      selectedLines: lines,
    });
  } else if (q.data !== undefined && fileContent === null && renderedContent !== null) {
    // Release retained text buffer when switching to a binary, oversized, or missing file
    setRenderedContent(null);
  }

  // Only show the `<Loading />` skeleton overlay when we have no previous file OR loading lasts > 180ms.
  const loading = !q.error && q.data === undefined;
  const [slowLoading, setSlowLoading] = useState(false);
  useEffect(() => {
    if (!loading || !renderedContent) {
      setSlowLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoading(true), 180);
    return () => window.clearTimeout(timer);
  }, [loading, renderedContent]);
  const showLoadingOverlay = loading && (!renderedContent || slowLoading);

  const { item, editActive, editorReady, startEditAt, onItemEditChange, dirty, changedOnDisk, save, discard } =
    useEditing(
      worktree,
      path,
      effectiveSource ? undefined : q.data,
      effectiveSource ? 0 : q.dataUpdatedAt,
      !effectiveSource,
      handle,
      viewportScroller,
      editScroller,
      canComment ? sourceComments.annotations : undefined,
      canComment ? sourceComments.signature : "",
    );
  const items = useMemo(() => (item ? [item] : []), [item]);
  const scroller = editActive && editorReady ? editScroller : viewportScroller;

  useFindShortcut(editActive && editorReady ? handle : viewportHandle, scroller);

  // F7 / Shift+F7: step through Git diff hunks directly inside Files source view
  useEffect(() => {
    stopIdx.current = -1;
    if (diffStops.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (hasModalDialog()) return;
      e.preventDefault();
      const dir = e.shiftKey ? -1 : 1;
      const next =
        stopIdx.current < 0
          ? dir === 1
            ? 0
            : diffStops.length - 1
          : (stopIdx.current + dir + diffStops.length) % diffStops.length;
      stopIdx.current = next;
      const lineNumber = diffStops[next];
      onSelectLines?.({ start: lineNumber, end: lineNumber });
      if (editActive) {
        handle.current?.scrollTo({ type: "line", id: path, lineNumber, align: "center" });
        handle.current?.setSelectedLines({ id: path, range: { start: lineNumber, end: lineNumber } });
      } else {
        viewportHandle.current?.scrollToLine(lineNumber, "center");
        viewportHandle.current?.setSelectedLines({ start: lineNumber, end: lineNumber });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [diffStops, path, onSelectLines, editActive]);

  const onGutterUtilityClick = canComment
    ? (range: SelectedLineRange) => {
        sourceComments.onAdd(range);
        requestAnimationFrame(() => {
          handle.current?.setSelectedLines(null);
          viewportHandle.current?.setSelectedLines(null);
        });
      }
    : undefined;

  const onViewportTokenClick = useCallback(
    (info: { tokenText: string; lineNumber: number; charOffset: number }, event: MouseEvent) => {
      const loc = {
        path: effectivePath,
        line: info.lineNumber,
        col: info.charOffset,
        token: info.tokenText,
        content: effectiveSource || dirty ? fileContent : undefined,
        anchor: { x: event.clientX, y: event.clientY },
      };
      if (event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        void findReferences(loc);
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        void goToDefinition(loc);
      }
    },
    [findReferences, goToDefinition, effectivePath, effectiveSource, dirty, fileContent],
  );

  // A selection the user just made by clicking line numbers: mirror it in the
  // URL, but don't scroll to it (it is already where they clicked).
  const userPick = useRef<string | null>(null);
  const onLineSelected = useCallback(
    (range: SelectedLineRange | null) => {
      const r = range ? { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) } : null;
      userPick.current = r ? `${r.start}-${r.end}` : null;
      onSelectLines?.(r);
    },
    [onSelectLines],
  );

  // Record & restore per-file scroll offsets so switching tabs doesn't snap back to line 1.
  const renderedPath = renderedContent?.path ?? "";
  const lastRenderedTarget = useRef(`${worktree}\0${renderedPath}`);
  useEffect(() => {
    if (!viewportScroller || !renderedPath) return;
    const key = scrollKey(worktree, "code", renderedPath);
    const onScroll = () => {
      saveScrollPos(key, { scrollTop: viewportScroller.scrollTop, scrollLeft: viewportScroller.scrollLeft });
    };
    viewportScroller.addEventListener("scroll", onScroll, { passive: true });
    return () => viewportScroller.removeEventListener("scroll", onScroll);
  }, [worktree, renderedPath, viewportScroller]);

  useLayoutEffect(() => {
    const target = `${worktree}\0${renderedPath}`;
    if (lastRenderedTarget.current === target) return;
    lastRenderedTarget.current = target;
    userPick.current = null;
    if (!lines && viewportScroller) {
      const saved = renderedPath ? readScrollPos(scrollKey(worktree, "code", renderedPath)) : null;
      viewportScroller.scrollTop = saved?.scrollTop ?? 0;
      viewportScroller.scrollLeft = saved?.scrollLeft ?? 0;
    }
  }, [worktree, renderedPath, viewportScroller, lines]);

  const jumpSeq = useJumpSeqStore((s) => s.seq);
  const lastScrolledLines = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the range's numbers and explicit jumpSeq trigger re-scroll
  useEffect(() => {
    const linesKey = lines ? `${path}:${lines.start}-${lines.end}:${jumpSeq}` : null;
    if (editActive && editorReady) {
      const h = handle.current;
      if (!h || !items.length) return;
      if (!lines) {
        lastScrolledLines.current = null;
        h.clearSelectedLines();
        return;
      }
      const alreadyScrolled =
        lastScrolledLines.current === linesKey || userPick.current === `${lines.start}-${lines.end}`;
      lastScrolledLines.current = linesKey;
      const t = window.setTimeout(() => {
        h.setSelectedLines({ id: path, range: lines });
        if (!alreadyScrolled) {
          h.scrollTo({ type: "line", id: path, lineNumber: lines.start, align: "center" });
        }
      }, 0);
      return () => window.clearTimeout(t);
    }
    if (editActive) return;
    const vh = viewportHandle.current;
    if (!vh || fileContent === null) return;
    if (!lines) {
      lastScrolledLines.current = null;
      vh.clearSelectedLines();
      return;
    }
    if (userPick.current === `${lines.start}-${lines.end}` || lastScrolledLines.current === linesKey) return;
    lastScrolledLines.current = linesKey;
    const t = window.setTimeout(() => {
      vh.scrollToLine(lines.start, "center");
    }, 0);
    return () => window.clearTimeout(t);
  }, [path, lines?.start, lines?.end, jumpSeq, items, editActive, editorReady, fileContent]);

  const reason = q.data ? unrenderable(q.data) : null;
  const textContent = q.data?.kind === "text" ? q.data.content : null;
  const lineCount = useMemo(() => {
    if (textContent === null) return null;
    let count = 1;
    for (let i = 0; i < textContent.length; i++) {
      if (textContent.charCodeAt(i) === 10) count++;
    }
    return count;
  }, [textContent]);
  const editCss = useMemo(
    () => buildEditSurfaceCss(codeOptions.unsafeCSS, lineCount ?? 1, canComment, gutterCss),
    [lineCount, canComment, gutterCss],
  );

  const qc = useQueryClient();
  const hunkUndos = useFileHunkUndos(worktree, path);
  const lastHunkUndo = !effectiveSource ? (hunkUndos.at(-1) ?? null) : null;
  const [undoingHunk, setUndoingHunk] = useState(false);
  const undoLastHunk = useCallback(async () => {
    if (!lastHunkUndo || undoingHunk) return;
    setUndoingHunk(true);
    try {
      const res = await applyHunkUndo(worktree, path, lastHunkUndo);
      qc.invalidateQueries({ queryKey: keys.file(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.lineChanges(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.changes(worktree) });
      qc.invalidateQueries({ queryKey: ["blame", worktree, path] });
      if (res.status === "ok") toast.success(`已撤销「${lastHunkUndo.label}」的还原`);
      else if (res.status === "conflict") toast.error("文件在还原后已被修改（如 Agent 并行编辑），无法安全撤销");
      else toast.error("无法撤销还原", { description: res.message });
    } finally {
      setUndoingHunk(false);
    }
  }, [lastHunkUndo, undoingHunk, worktree, path, qc]);

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    lineHeight,
    themeType,
    handle,
    viewportHandle,
    blameRef,
    editActive,
    editorReady,
    startEditAt,
    goToDefinition,
    findReferences,
    onViewportTokenClick,
    editCss,
    gutterDiff,
    gutterBlocks,
    fileOldPath: fileChange?.old_path ?? null,
    gutterPopup,
    onGutterDiffClick: !effectiveSource && gutterBlocks && gutterBlocks.length > 0 ? onGutterDiffClick : undefined,
    onStepGutterPopup,
    onOpenFullDiffFromPopup,
    closeGutterPopup,
    annotatedLines,
    onLineEnter,
    onLineLeave,
    wrap,
    canBlame,
    blameOn,
    lineBlameOn,
    effectivePath,
    effectiveRevision,
    isReadOnly: !!effectiveSource,
    blameStack,
    pushBlamePrevious,
    popBlameStep,
    jumpBlameStack,
    hasIgnoreRevs,
    setHasIgnoreRevs,
    blameIgnoreRevs,
    toggleBlameIgnoreRevs,
    scroller,
    setViewportScroller,
    setEditScroller,
    overlayHost,
    setOverlayHost,
    q,
    items,
    onLineSelected,
    reason,
    lineCount,
    lines,
    onItemEditChange,
    dirty,
    changedOnDisk,
    save: () => void save("manual"),
    overwrite: () => void save("force"),
    discard,
    canComment,
    fileContent,
    renderedContent,
    loading,
    showLoadingOverlay,
    outdatedComments: canComment ? sourceComments.outdated : [],
    onGutterUtilityClick,
    onAddFileComment: () => openFileComment(path),
    hunkUndoCount: effectiveSource ? 0 : hunkUndos.length,
    lastHunkUndoLabel: lastHunkUndo?.label ?? null,
    undoingHunk,
    undoLastHunk: () => void undoLastHunk(),
  };
}

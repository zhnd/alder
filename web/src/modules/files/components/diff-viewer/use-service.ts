import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { CodeViewDiffItem } from "@pierre/diffs/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { api, type FileContent, keys } from "@/api";
import type { ViewportDiffHandle } from "@/components/code-surface/viewport-diff";
import { diffFiles, diffSignature, lineDiffType } from "@/lib/diff-options";
import { useCodeThemeType } from "@/lib/highlight";
import { type Preferences, useCodeLineHeight, usePreferences } from "@/lib/state/preferences";

import { useFindReferences, useGoToDefinition } from "../../definition";
import { previewKind, unrenderable } from "../../libs";
import { type LineRange, useFindShortcut, type ViewerHandle } from "../../viewer";
import { changeStops } from "./libs";
import type { Props, Unchanged } from "./types";
import { useDiffEditing } from "./use-editing";
import { useHunkNav } from "./use-hunk-nav";

/** Two columns unless the reader chose unified; shared by every diff. */
export function useDiffStyle() {
  const style = usePreferences((s) => s.diffStyle);
  const set = usePreferences((s) => s.set);
  return [style, (v: Preferences["diffStyle"]) => set("diffStyle", v)] as const;
}

export function useService({ worktree, path, oldPath, source, dialog, comments, placeholder, editable }: Props) {
  const diffHandle = useRef<ViewportDiffHandle | null>(null);
  const editorHandle = useRef<ViewerHandle | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const [style, setStyle] = useDiffStyle();
  const wrap = usePreferences((s) => s.wrap);
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const setPreference = usePreferences((s) => s.set);
  const toggleIgnoreWhitespace = () => setPreference("diffIgnoreWhitespace", !ignoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inlineMode = usePreferences((s) => s.diffInline);
  const setInlineMode = (v: Preferences["diffInline"]) => setPreference("diffInline", v);
  const inline = lineDiffType(inlineMode);
  const [hasExpandedHunks, setHasExpandedHunks] = useState(false);
  const collapseExpandedHunks = useCallback(() => {
    diffHandle.current?.collapseAllHunks();
  }, []);
  const indicators = usePreferences((s) => s.diffIndicators);
  const q = useQuery({
    queryKey: source?.queryKey ?? keys.diff(worktree, path),
    queryFn: () => (source ? source.load() : api.diff(worktree, path, oldPath)),
    gcTime: 20_000,
  });

  // The diff settings change the diff, so they are part of its cache keys.
  const signature = diffSignature({ diffIgnoreWhitespace: ignoreWhitespace, diffContext: context });
  const sourceKey = source ? JSON.stringify(source.queryKey) : "worktree";
  const version = `${sourceKey}:${q.dataUpdatedAt}:${signature}`;
  const fileDiff = useMemo(() => {
    const changes = q.data?.changes;
    if (!q.data || !changes || unrenderable(q.data.old) || unrenderable(q.data.new)) return undefined;
    const text = (c: FileContent | null) => (c?.kind === "text" ? c.content : "");
    const v = `${sourceKey}:${q.dataUpdatedAt}`;
    return diffFiles(
      { name: oldPath ?? path, contents: text(q.data.old), cacheKey: `${worktree}:old:${path}:${v}:${signature}` },
      { name: path, contents: text(q.data.new), cacheKey: `${worktree}:new:${path}:${v}:${signature}` },
      changes,
      { diffIgnoreWhitespace: ignoreWhitespace, diffContext: context },
    );
  }, [q.data, q.dataUpdatedAt, sourceKey, worktree, path, oldPath, signature, ignoreWhitespace, context]);

  const currentOnly: "old" | "new" | undefined = q.data
    ? !q.data.old
      ? "new"
      : !q.data.new
        ? "old"
        : undefined
    : undefined;

  // Keep the last rendered diff's complete display snapshot (including `path`, `oldName`, `only`,
  // and `version`) during brief loads so switching between newly created/deleted/modified files
  // never flips FluidDiff from single-column to split-column or tears down ViewportTokenizer.
  const [renderedSnapshot, setRenderedSnapshot] = useState<{
    diff: FileDiffMetadata;
    path: string;
    oldName: string;
    only: "old" | "new" | undefined;
    version: string;
  } | null>(() => (fileDiff ? { diff: fileDiff, path, oldName: oldPath ?? path, only: currentOnly, version } : null));
  if (
    fileDiff &&
    (renderedSnapshot?.diff !== fileDiff ||
      renderedSnapshot?.path !== path ||
      renderedSnapshot?.only !== currentOnly ||
      renderedSnapshot?.version !== version)
  ) {
    setRenderedSnapshot({ diff: fileDiff, path, oldName: oldPath ?? path, only: currentOnly, version });
  } else if (q.data !== undefined && !fileDiff && renderedSnapshot !== null) {
    // Release retained diff metadata when switching to an image, binary, or unchanged file
    setRenderedSnapshot(null);
  }
  const renderedDiff = renderedSnapshot?.diff;

  const loading = !q.error && !q.data;
  const [slowLoading, setSlowLoading] = useState(false);
  useEffect(() => {
    if (!loading || !renderedSnapshot) {
      setSlowLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoading(true), 180);
    return () => window.clearTimeout(timer);
  }, [loading, renderedSnapshot]);
  const showLoadingOverlay = loading && (!renderedSnapshot || slowLoading);

  const newSide = q.data?.new;
  const newDiskText = newSide?.kind === "text" ? newSide.content : null;
  const canEdit = !!editable && !dialog && !!fileDiff && newSide?.kind === "text" && !newSide.lossy && !newSide.symlink;

  const edit = useDiffEditing({
    worktree,
    path,
    canEdit,
    style,
    setStyle,
    fileDiff,
    newDiskText,
    handle: editorHandle,
    scroller,
  });

  useFindShortcut(edit.isEditing ? editorHandle : diffHandle, scroller);

  // Only needed when `@pierre/diffs` CodeView is actively mounted for editing
  const contentKey = edit.isEditing
    ? `edit:${worktree}:${path}`
    : `${sourceKey}:${path}:${q.dataUpdatedAt}:${signature}:${comments?.signature ?? ""}`;
  const [revision, setRevision] = useState({ key: contentKey, n: 1 });
  if (revision.key !== contentKey) setRevision({ key: contentKey, n: revision.n + 1 });

  const [selectedLines, setSelectedLines] = useState<LineRange | null>(null);
  const [rawSelection, setRawSelection] = useState<SelectedLineRange | null>(null);
  const onLineSelected = useCallback((range: SelectedLineRange | null) => {
    setRawSelection(range);
    setSelectedLines(range ? { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) } : null);
  }, []);

  // Reset scroll and selection synchronously BEFORE paint when the newly loaded diff replaces the previous one
  // (never prematurely while the old diff is still shown during loading).
  const lastRenderedDiff = useRef(renderedDiff);
  useLayoutEffect(() => {
    if (lastRenderedDiff.current === renderedDiff) return;
    lastRenderedDiff.current = renderedDiff;
    setSelectedLines(null);
    setRawSelection(null);
    diffHandle.current?.clearSelectedLines();
    editorHandle.current?.clearSelectedLines();
    if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }, [renderedDiff, scroller]);

  const annotations = comments?.annotations;
  const editItems = useMemo(
    (): CodeViewDiffItem[] =>
      edit.isEditing && edit.activeFileDiff
        ? [
            {
              id: path,
              type: "diff",
              fileDiff: edit.activeFileDiff,
              annotations,
              version: revision.n,
              edit: true,
            },
          ]
        : [],
    [edit.isEditing, edit.activeFileDiff, annotations, revision.n, path],
  );

  // The gutter "+" comments on the selected lines, else the hovered one.
  const onGutterUtilityClick =
    comments && fileDiff
      ? (range: SelectedLineRange) => {
          comments.onAdd(range, fileDiff);
          requestAnimationFrame(() => {
            diffHandle.current?.setSelectedLines(null);
            editorHandle.current?.setSelectedLines(null);
          });
        }
      : undefined;

  const renderViewportAnnotation =
    comments && fileDiff ? (annotation: DiffLineAnnotation) => comments.render(annotation, fileDiff) : undefined;

  const onViewportTokenClick = useCallback(
    (
      {
        tokenText,
        lineNumber,
        charOffset,
        side,
      }: { tokenText: string; lineNumber: number; charOffset: number; side: "additions" | "deletions" },
      ev: MouseEvent,
    ) => {
      const sidePath = side === "deletions" ? (oldPath ?? path) : path;
      const sideContent =
        side === "deletions"
          ? q.data?.old?.kind === "text"
            ? q.data.old.content
            : undefined
          : source
            ? q.data?.new?.kind === "text"
              ? q.data.new.content
              : undefined
            : undefined;
      const loc = {
        path: sidePath,
        line: lineNumber,
        col: charOffset,
        token: tokenText,
        content: sideContent,
        anchor: { x: ev.clientX, y: ev.clientY },
      };
      if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
        ev.preventDefault();
        void findReferences(loc);
      } else if (ev.metaKey || ev.ctrlKey) {
        ev.preventDefault();
        void goToDefinition(loc);
      }
    },
    [path, oldPath, q.data, source, goToDefinition, findReferences],
  );

  // A raster image is compared as pictures, not bytes: worktree vs HEAD, or source blobs.
  const image = useMemo(() => {
    if (!q.data || previewKind(path) !== "image" || (source && !source.images)) return null;
    const ver = q.dataUpdatedAt;
    const old = source?.images?.old;
    const neu = source?.images?.new;
    const before = oldPath ?? path;
    return {
      oldUrl: !q.data.old
        ? null
        : old
          ? api.rawUrl(worktree, before, { oid: old })
          : api.rawUrl(worktree, before, { revision: "HEAD", version: ver }),
      newUrl: !q.data.new
        ? null
        : neu
          ? api.rawUrl(worktree, path, { oid: neu })
          : api.rawUrl(worktree, path, { version: ver }),
    };
  }, [q.data, q.dataUpdatedAt, source, worktree, path, oldPath]);

  const reason = q.data && !image ? (unrenderable(q.data.old) ?? unrenderable(q.data.new)) : null;
  const ready = !!fileDiff && !reason && !q.error && !placeholder;
  const stops = useMemo(() => (placeholder ? [] : changeStops(fileDiff)), [fileDiff, placeholder]);
  const unchanged = useMemo((): Unchanged | null => {
    if (!ready || !fileDiff || fileDiff.hunks.length > 0 || !q.data) return null;
    if (ignoreWhitespace && (q.data.changes?.exact.length ?? 0) > 0) return "whitespace";
    if (!q.data.old) return "created";
    if (!q.data.new) return "removed";
    if (oldPath && oldPath !== path) return "renamed";
    return "same";
  }, [ready, fileDiff, q.data, ignoreWhitespace, oldPath, path]);
  const stats = useMemo(() => {
    if (!fileDiff) return null;
    let add = 0;
    let del = 0;
    for (const h of fileDiff.hunks) {
      add += h.additionLines;
      del += h.deletionLines;
    }
    return { add, del, created: !q.data?.old, removed: !q.data?.new };
  }, [fileDiff, q.data]);

  const fluid = style === "fluid";
  const nav = useHunkNav({
    worktree,
    path,
    oldPath,
    dialog,
    fluid,
    fileDiff,
    stops,
    diffData: q.data,
    ignoreWhitespace,
    placeholder: !!placeholder,
    canEdit,
    isEditing: edit.isEditing,
    dirty: edit.dirty,
    newDiskText,
    diffHandle,
    editorHandle,
  });

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    diffHandle,
    editorHandle,
    setScroller,
    goToDefinition,
    findReferences,
    canEdit,
    canCopyHunk: nav.canCopyHunk,
    copyCurrentHunk: nav.copyCurrentHunk,
    canRevertHunk: nav.canRevertHunk,
    reverting: nav.reverting,
    revertCurrentHunk: nav.revertCurrentHunk,
    undoCount: nav.undoCount,
    lastUndoLabel: nav.lastUndoLabel,
    undoing: nav.undoing,
    undoLastRevert: nav.undoLastRevert,
    hasExpandedHunks,
    setHasExpandedHunks,
    collapseExpandedHunks,
    isEditing: edit.isEditing,
    dirty: edit.dirty,
    changedOnDisk: edit.changedOnDisk,
    toggleEdit: edit.toggleEdit,
    save: edit.save,
    overwrite: edit.overwrite,
    discardEdit: edit.discardEdit,
    onItemEditChange: edit.onItemEditChange,
    style,
    setStyle: edit.setStyle,
    wrap,
    ignoreWhitespace,
    toggleIgnoreWhitespace,
    unchanged,
    lineHeight,
    themeType,
    inlineMode,
    setInlineMode,
    inline,
    indicators,
    q,
    editItems,
    selectedLines,
    rawSelection,
    onLineSelected,
    onGutterUtilityClick,
    renderViewportAnnotation,
    onViewportTokenClick,
    reason,
    image,
    fluid,
    fluidTarget: nav.fluidTarget,
    fluidLineTarget: nav.fluidLineTarget,
    fileDiff,
    renderedDiff,
    renderedSnapshot,
    loading,
    showLoadingOverlay,
    version,
    stops,
    stats,
    at: nav.at,
    go: nav.go,
  };
}

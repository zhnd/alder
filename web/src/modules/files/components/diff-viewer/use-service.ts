import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { CodeViewDiffItem } from "@pierre/diffs/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
  const inline = lineDiffType(inlineMode);
  const indicators = usePreferences((s) => s.diffIndicators);
  const q = useQuery({
    queryKey: source?.queryKey ?? keys.diff(worktree, path),
    queryFn: () => (source ? source.load() : api.diff(worktree, path, oldPath)),
    gcTime: 10_000,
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

  // Keep the last rendered diff available during brief loads so ViewportDiff stays mounted and reuses DOM nodes
  const [renderedDiff, setRenderedDiff] = useState<FileDiffMetadata | undefined>(fileDiff);
  if (fileDiff && fileDiff !== renderedDiff) setRenderedDiff(fileDiff);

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

  // Reset scroll and selection when switching to another file or diff source
  const diffTarget = `${worktree}\0${path}\0${sourceKey}`;
  const lastDiffTarget = useRef(diffTarget);
  useEffect(() => {
    if (lastDiffTarget.current === diffTarget) return;
    lastDiffTarget.current = diffTarget;
    setSelectedLines(null);
    setRawSelection(null);
    diffHandle.current?.clearSelectedLines();
    editorHandle.current?.clearSelectedLines();
    if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }, [diffTarget, scroller]);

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
    ({ tokenText }: { tokenText: string; lineNumber: number }, ev: MouseEvent) => {
      if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
        ev.preventDefault();
        findReferences(tokenText);
      } else if (ev.metaKey || ev.ctrlKey) {
        ev.preventDefault();
        goToDefinition(tokenText, path);
      }
    },
    [path, goToDefinition, findReferences],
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
    canRevertHunk: nav.canRevertHunk,
    reverting: nav.reverting,
    revertCurrentHunk: nav.revertCurrentHunk,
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
    version,
    stops,
    stats,
    at: nav.at,
    go: nav.go,
  };
}

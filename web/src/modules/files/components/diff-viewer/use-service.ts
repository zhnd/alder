import type { SelectedLineRange } from "@pierre/diffs";
import { type CodeViewDiffItem, useWorkerPool } from "@pierre/diffs/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type FileContent, keys } from "@/api";
import { diffFiles, diffSignature, lineDiffType } from "@/lib/diff-options";
import { useCodeThemeType } from "@/lib/highlight";
import { evictLargeHighlights, LARGE_HIGHLIGHT_LINES } from "@/lib/highlight-cache";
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
  const handle = useRef<ViewerHandle | null>(null);
  const pool = useWorkerPool();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  useFindShortcut(handle, scroller);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const [style, setStyle] = useDiffStyle();
  const wrap = usePreferences((s) => s.wrap);
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const setPreference = usePreferences((s) => s.set);
  const toggleIgnoreWhitespace = () => setPreference("diffIgnoreWhitespace", !ignoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inline = lineDiffType(usePreferences((s) => s.diffInline));
  const indicators = usePreferences((s) => s.diffIndicators);
  const q = useQuery({
    queryKey: source?.queryKey ?? keys.diff(worktree, path),
    queryFn: () => (source ? source.load() : api.diff(worktree, path, oldPath)),
  });

  // The diff settings change the diff, so they are part of its cache keys.
  const signature = diffSignature({ diffIgnoreWhitespace: ignoreWhitespace, diffContext: context });
  // Diffs of one path from other sources (a commit, an earlier review) must not share highlight caches.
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

  const newSide = q.data?.new;
  const newDiskText = newSide?.kind === "text" ? newSide.content : null;
  const canEdit = !!editable && !dialog && !!fileDiff && newSide?.kind === "text" && !newSide.lossy && !newSide.symlink;

  const edit = useDiffEditing({ worktree, path, canEdit, style, setStyle, fileDiff, newDiskText, handle });

  // CodeView keeps an item it shows until the item's version changes: count every
  // change of the file, source, diff data, diff settings, comments, or edit toggle.
  const contentKey = edit.isEditing
    ? `edit:${worktree}:${path}`
    : `${sourceKey}:${path}:${q.dataUpdatedAt}:${signature}:${comments?.signature ?? ""}`;
  const [revision, setRevision] = useState({ key: contentKey, n: 1 });
  if (revision.key !== contentKey) setRevision({ key: contentKey, n: revision.n + 1 });

  // Evict large (>800-line) diff HASTs from previously viewed files as we step through diffs
  const activeDiffCacheKey = edit.activeFileDiff?.cacheKey;
  useEffect(() => {
    evictLargeHighlights(pool, LARGE_HIGHLIGHT_LINES, activeDiffCacheKey);
    return () => {
      evictLargeHighlights(pool, LARGE_HIGHLIGHT_LINES);
    };
  }, [pool, activeDiffCacheKey]);

  const [selectedLines, setSelectedLines] = useState<LineRange | null>(null);
  const onLineSelected = useCallback((range: SelectedLineRange | null) => {
    setSelectedLines(range ? { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) } : null);
  }, []);

  // Reusing DiffViewer across files keeps CodeView's DOM & compositing layers alive;
  // reset scroll and line selection only when switching to another file or diff source.
  const diffTarget = `${worktree}\0${path}\0${sourceKey}`;
  const lastDiffTarget = useRef(diffTarget);
  useEffect(() => {
    if (lastDiffTarget.current === diffTarget) return;
    lastDiffTarget.current = diffTarget;
    setSelectedLines(null);
    handle.current?.clearSelectedLines();
    if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }, [diffTarget, scroller]);
  const annotations = comments?.annotations;
  const items = useMemo(
    (): CodeViewDiffItem[] =>
      edit.activeFileDiff
        ? [
            {
              id: path,
              type: "diff",
              fileDiff: edit.activeFileDiff,
              annotations,
              version: revision.n,
              edit: edit.isEditing,
            },
          ]
        : [],
    [edit.activeFileDiff, annotations, revision.n, path, edit.isEditing],
  );

  // The gutter "+" comments on the selected lines when there are some (a drag selects them),
  // else on the hovered one. Clear selection afterwards so the next "+" does not reuse it.
  const onGutterUtilityClick =
    comments && fileDiff
      ? (range: SelectedLineRange) => {
          comments.onAdd(range, fileDiff);
          requestAnimationFrame(() => handle.current?.setSelectedLines(null));
        }
      : undefined;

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
    handle,
  });

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    handle,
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
    inline,
    indicators,
    q,
    items,
    selectedLines,
    onLineSelected,
    onGutterUtilityClick,
    reason,
    image,
    fluid,
    fluidTarget: nav.fluidTarget,
    fluidLineTarget: nav.fluidLineTarget,
    fileDiff,
    version,
    stops,
    stats,
    at: nav.at,
    go: nav.go,
  };
}

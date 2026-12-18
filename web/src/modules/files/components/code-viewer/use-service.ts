import type { SelectedLineRange } from "@pierre/diffs/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { api, type FileContent, keys, queries } from "@/api";
import type { ViewportCodeHandle } from "@/components/code-surface/viewport-code";
import { hasModalDialog } from "@/lib/dialog";
import { useCodeThemeType } from "@/lib/highlight";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { useOpenFileComment, useSourceComments } from "@/modules/changes/use-review-comments";
import { useIsGit } from "@/modules/workbench/worktree";

import { useFindReferences, useGoToDefinition } from "../../definition";
import { unrenderable } from "../../libs";
import { useFindShortcut, type ViewerHandle } from "../../viewer";
import { blameText, gutterDiffCss, gutterDiffMap, gutterDiffStops } from "./libs";
import type { Props } from "./types";
import { useEditing } from "./use-editing";

export function useService({ worktree, path, lines = null, onSelectLines, source }: Props) {
  const handle = useRef<ViewerHandle | null>(null);
  const viewportHandle = useRef<ViewportCodeHandle | null>(null);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  // blame and "source / changes" only make sense for the working copy of a repository
  const git = useIsGit();
  const blame = usePreferences((s) => s.blame);
  const wrap = usePreferences((s) => s.wrap);
  const blameOn = blame && !source && git;
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { onLineEnter, onLineLeave } = useLineBlame(worktree, path, !source && !blameOn && git, scroller);
  const q = useQuery({
    queryKey: source?.queryKey ?? keys.file(worktree, path),
    queryFn: (): Promise<FileContent | null> => (source ? source.load() : api.file(worktree, path)),
    gcTime: 60_000,
  });

  // Git gutter diff indicators for working-tree files that have changes against HEAD;
  // fetch only the changed line ranges (not both full file texts) to avoid duplicating megabytes in memory.
  const changesQ = useQuery({ ...queries.changes(worktree), enabled: !source && git });
  const fileChange = !source && git ? changesQ.data?.find((c) => c.path === path && c.kind !== "deleted") : undefined;
  const lineChangesQ = useQuery({
    queryKey: keys.lineChanges(worktree, path),
    queryFn: () => api.lineChanges(worktree, path, fileChange?.old_path ?? null),
    enabled: !!fileChange,
  });
  const gutterCss = useMemo(() => gutterDiffCss(lineChangesQ.data?.exact), [lineChangesQ.data?.exact]);
  const gutterDiff = useMemo(() => gutterDiffMap(lineChangesQ.data?.exact), [lineChangesQ.data?.exact]);
  const diffStops = useMemo(() => gutterDiffStops(lineChangesQ.data?.exact), [lineChangesQ.data?.exact]);
  const stopIdx = useRef(-1);

  const fileContent = q.data?.kind === "text" ? q.data.content : null;
  const canComment = !source && fileContent !== null;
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
      renderedContent?.path !== path ||
      renderedContent?.gutterDiff !== gutterDiff ||
      renderedContent?.annotatedLines !== annotatedLines ||
      renderedContent?.selectedLines?.start !== lines?.start ||
      renderedContent?.selectedLines?.end !== lines?.end)
  ) {
    setRenderedContent({
      code: fileContent,
      path,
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

  const { item, editActive, startEditAt, onItemEditChange, dirty, changedOnDisk, save, discard } = useEditing(
    worktree,
    path,
    q.data,
    q.dataUpdatedAt,
    !source,
    handle,
    scroller,
    canComment ? sourceComments.annotations : undefined,
    canComment ? sourceComments.signature : "",
  );
  const items = useMemo(() => (item ? [item] : []), [item]);

  useFindShortcut(editActive ? handle : viewportHandle, scroller);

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
    (info: { tokenText: string }, event: MouseEvent) => {
      if (event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        findReferences(info.tokenText);
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        goToDefinition(info.tokenText, path);
      }
    },
    [findReferences, goToDefinition, path],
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

  // Reset scroll synchronously BEFORE paint on the exact commit when the newly rendered file replaces the old one
  // (never prematurely while the old file is still visible during loading).
  const renderedPath = renderedContent?.path ?? "";
  const lastRenderedTarget = useRef(`${worktree}\0${renderedPath}`);
  useLayoutEffect(() => {
    const target = `${worktree}\0${renderedPath}`;
    if (lastRenderedTarget.current === target) return;
    lastRenderedTarget.current = target;
    userPick.current = null;
    if (!lines && scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }, [worktree, renderedPath, scroller, lines]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the range's numbers, not the object the URL parse makes each render
  useEffect(() => {
    if (editActive) {
      const h = handle.current;
      if (!h || !items.length) return;
      if (!lines) {
        h.clearSelectedLines();
        return;
      }
      if (userPick.current === `${lines.start}-${lines.end}`) return;
      const raf = requestAnimationFrame(() => {
        h.setSelectedLines({ id: path, range: lines });
        h.scrollTo({ type: "line", id: path, lineNumber: lines.start, align: "center" });
      });
      return () => cancelAnimationFrame(raf);
    }
    const vh = viewportHandle.current;
    if (!vh || fileContent === null) return;
    if (!lines) {
      vh.clearSelectedLines();
      return;
    }
    if (userPick.current === `${lines.start}-${lines.end}`) return;
    const t = window.setTimeout(() => {
      vh.scrollToLine(lines.start, "center");
    }, 0);
    return () => window.clearTimeout(t);
  }, [path, lines?.start, lines?.end, items, editActive, fileContent]);

  const reason = q.data ? unrenderable(q.data) : null;
  const lineCount = q.data?.kind === "text" ? q.data.content.split("\n").length : null;

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    lineHeight,
    themeType,
    handle,
    viewportHandle,
    editActive,
    startEditAt,
    goToDefinition,
    findReferences,
    onViewportTokenClick,
    gutterCss,
    gutterDiff,
    annotatedLines,
    onLineEnter,
    onLineLeave,
    wrap,
    blameOn,
    scroller,
    setScroller,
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
  };
}

/**
 * The hovered line's blame at the end of the line (GitLens). The file's blame
 * is read on the first hover (and shared with the blame gutter); the text is
 * put on the line element itself, so a pointer move re-renders nothing.
 * Scrolling clears it: the virtual list reuses line elements for other lines.
 */
function useLineBlame(worktree: string, path: string, enabled: boolean, scroller: HTMLElement | null) {
  const [wanted, setWanted] = useState<string | null>(null);
  const timeFormat = usePreferences((s) => s.timeFormat);
  const q = useQuery({
    queryKey: keys.blame(worktree, path),
    queryFn: () => api.blame(worktree, path),
    retry: false,
    staleTime: 60_000,
    enabled: enabled && wanted === path,
  });
  const hovered = useRef<{ el: HTMLElement; line: number } | null>(null);

  const clear = useCallback(() => {
    hovered.current?.el.removeAttribute("data-alder-blame");
  }, []);
  const show = useCallback(() => {
    const h = hovered.current;
    const text = h && q.data ? blameText(q.data, h.line, timeFormat) : null;
    if (h && text) h.el.setAttribute("data-alder-blame", text);
  }, [q.data, timeFormat]);

  // the blame arrived (or changed with the file) while a line is hovered
  useEffect(() => {
    clear();
    show();
  }, [clear, show]);

  useEffect(() => {
    if (!scroller) return;
    scroller.addEventListener("scroll", clear, { passive: true });
    return () => scroller.removeEventListener("scroll", clear);
  }, [scroller, clear]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: clear hovered element reference when switching files
  useEffect(() => {
    clear();
    hovered.current = null;
  }, [path, clear]);

  const onLineEnter = ({ lineNumber, lineElement }: { lineNumber: number; lineElement: HTMLElement }) => {
    if (!enabled) return;
    if (wanted !== path) setWanted(path);
    clear();
    hovered.current = { el: lineElement, line: lineNumber };
    show();
  };
  const onLineLeave = () => {
    clear();
    hovered.current = null;
  };
  return { onLineEnter, onLineLeave };
}

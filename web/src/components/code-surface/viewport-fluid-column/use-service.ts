import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";

import { buildPrefixTops } from "../block-window-libs";
import { findInLines } from "../find-bar/libs";
import { useFindNavigation, useFindState } from "../find-bar/use-viewer-find";
import { DIRECT_RENDER_THRESHOLD, remeasureVirtualizer, scrollToDirectRow, useBlockWindow } from "../use-block-window";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import { resolveTokenCharOffset } from "../viewport-code/libs";
import { buildFluidColumnRows } from "../viewport-diff/libs";
import { buildFluidRuler, collectMaxFluidLineIndex, computeNextFluidSelection, indexFluidAnnotations } from "./libs";
import type { FluidRuler, ViewportFluidColumnProps } from "./types";

const EMPTY_NUMS: readonly number[] = Object.freeze([]);
const SEPARATOR_HEIGHT = 28;
const EMPTY_ANNOTATIONS: readonly { key: string; annotation: DiffLineAnnotation }[] = Object.freeze([]);
const PAD_TOP = 4;

export function useService({
  diff,
  side,
  path,
  blocks,
  expandedHunks,
  onExpandHunk,
  wrap,
  lineHeight,
  diffIndicators,
  handleRef,
  scrollerRef,
  enableGutterUtility,
  onGutterUtilityClick,
  annotations,
  onTokenClick,
}: ViewportFluidColumnProps) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const domMetricsRef = useRef<{
    rows: typeof rows;
    annotations: typeof annotations;
    width: number;
    height: number;
    starts: Float64Array;
    sizes: Float64Array;
  } | null>(null);
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      setScrollEl(el);
      scrollerRef?.(el);
    },
    [scrollerRef],
  );

  const sourceLines = side === "old" ? diff.deletionLines : diff.additionLines;
  const tokenizer = useViewportTokenizer(sourceLines, path, 0);

  const model = useMemo(
    () => buildFluidColumnRows(diff, side, blocks, expandedHunks),
    [diff, side, blocks, expandedHunks],
  );
  const { rows, lineToRow, separators } = model;

  const annotationMap = useMemo(() => indexFluidAnnotations(annotations), [annotations]);

  const hasAnnotations = annotationMap.size > 0;
  const dynamicHeight = wrap || hasAnnotations;
  const directMode = rows.length <= DIRECT_RENDER_THRESHOLD;
  const virtualDynamic = !directMode && dynamicHeight;

  const [selection, setSelection] = useState<SelectedLineRange | null>(null);
  const anchorLine = useRef<number | null>(null);

  const hasSelection = selection !== null;
  const find = useFindState(diff, scrollEl, hasSelection);
  const findLineRange = useMemo(
    () =>
      find.inSelection && selection
        ? { start: Math.min(selection.start, selection.end) - 1, end: Math.max(selection.start, selection.end) - 1 }
        : null,
    [find.inSelection, selection],
  );
  const findResults = useMemo(
    () => (find.open && find.options.query ? findInLines(tokenizer.lines, find.options, findLineRange) : null),
    [find.open, find.options, tokenizer.lines, findLineRange],
  );
  // Map every match's 0-based file line to its visible row (or its enclosing collapsed separator row)
  const matchRows = useMemo(() => {
    if (!findResults || findResults.matches.length === 0) return EMPTY_NUMS;
    return findResults.matches.map((m) => {
      const r = lineToRow[m.lineIndex];
      if (r >= 0) return r;
      const sep = separators.find((s) => m.lineIndex >= s.fromIdx && m.lineIndex <= s.toIdx);
      return sep ? sep.rowIndex : 0;
    });
  }, [findResults, lineToRow, separators]);

  // Deterministic prefix-sum row tops whenever rows are fixed height (both directMode and blockWindow)
  const fixedRowHeights = useMemo(
    () => (dynamicHeight ? null : rows.map((r) => (r.type === "separator" ? SEPARATOR_HEIGHT : lineHeight))),
    [dynamicHeight, rows, lineHeight],
  );
  const fixedTops = useMemo(
    () => (fixedRowHeights ? buildPrefixTops(rows.length, lineHeight, fixedRowHeights) : null),
    [fixedRowHeights, rows.length, lineHeight],
  );

  const blockWindow = useBlockWindow({
    count: rows.length,
    rowHeight: lineHeight,
    rowHeights: fixedRowHeights,
    scrollEl,
    enabled: !directMode && !dynamicHeight,
    resetKey: diff,
    directThreshold: 0,
  });

  const virtualizer = useVirtualizer({
    count: virtualDynamic ? rows.length : 0,
    getScrollElement: () => scrollEl,
    estimateSize: (index) => (rows[index]?.type === "separator" ? SEPARATOR_HEIGHT : lineHeight),
    overscan: 35,
    useFlushSync: false,
    measureElement: virtualDynamic ? (el) => el.getBoundingClientRect().height : undefined,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when diff, rows, or layout metrics change
  useEffect(() => {
    if (virtualDynamic) remeasureVirtualizer(virtualizer, scrollEl);
  }, [virtualDynamic, diff, rows, wrap, lineHeight, hasAnnotations, scrollEl]);

  const blockScrollToIndex = blockWindow?.scrollToIndex;
  const scrollToRowIndex = useCallback(
    (rowIdx: number, align: "start" | "center" | "auto" = "center") => {
      if (directMode) {
        scrollToDirectRow(scrollEl, rowIdx, align);
      } else if (blockScrollToIndex) {
        blockScrollToIndex(rowIdx, align);
      } else {
        virtualizer.scrollToIndex(rowIdx, { align });
      }
    },
    [directMode, scrollEl, blockScrollToIndex, virtualizer],
  );

  const findNav = useFindNavigation({
    state: find,
    matchRows,
    totalRows: rows.length,
    scrollEl,
    lineHeight,
    scrollToRow: scrollToRowIndex,
  });
  const activeMatch = findResults && findNav.matchCount > 0 ? findResults.matches[findNav.activeIndex] : null;

  // Auto-expand collapsed separator when active match lands inside a folded unchanged region
  useEffect(() => {
    if (!find.open || !activeMatch) return;
    if (lineToRow[activeMatch.lineIndex] >= 0) return;
    const sep = separators.find((s) => activeMatch.lineIndex >= s.fromIdx && activeMatch.lineIndex <= s.toIdx);
    if (!sep) return;
    const sepRow = rows[sep.rowIndex];
    if (sepRow?.type === "separator") onExpandHunk(sepRow.gapIndex, "all");
  }, [find.open, activeMatch, lineToRow, separators, rows, onExpandHunk]);

  const getRuler = useCallback((): FluidRuler | null => {
    const totalLines = sourceLines.length;
    if (totalLines === 0) {
      return { lines: 0, lineTop: () => 0, lineTops: (ps) => new Float64Array(ps.length) };
    }
    // In direct dynamic mode (wrap ON or comments, <= 2,000 rows), cache exact laid-out DOM positions
    // keyed by (rows, annotations, width, scrollHeight) so wheel/scroll frames do zero DOM reads.
    let domStarts: Float64Array | null = null;
    let domSizes: Float64Array | null = null;
    if (!fixedTops && directMode) {
      const listEl = listRef.current;
      if (!listEl || listEl.children.length < rows.length) return null;
      const width = listEl.clientWidth;
      const height = listEl.scrollHeight;
      const prev = domMetricsRef.current;
      if (
        prev &&
        prev.rows === rows &&
        prev.annotations === annotations &&
        prev.width === width &&
        prev.height === height
      ) {
        domStarts = prev.starts;
        domSizes = prev.sizes;
      } else {
        domStarts = new Float64Array(rows.length);
        domSizes = new Float64Array(rows.length);
        for (let i = 0; i < rows.length; i++) {
          const child = listEl.children[i] as HTMLElement;
          domStarts[i] = child.offsetTop;
          domSizes[i] = child.offsetHeight;
        }
        domMetricsRef.current = { rows, annotations, width, height, starts: domStarts, sizes: domSizes };
      }
    }
    return buildFluidRuler({
      totalLines: sourceLines.length,
      rows,
      lineToRow,
      separators,
      lineHeight,
      padTop: PAD_TOP,
      separatorHeight: SEPARATOR_HEIGHT,
      fixedTops,
      domStarts,
      domSizes,
      virtualCache: fixedTops || domStarts ? null : virtualizer.measurementsCache,
    });
  }, [sourceLines.length, rows, annotations, lineToRow, separators, lineHeight, fixedTops, directMode, virtualizer]);

  const pendingScroll = useRef<{ lineNumber: number; align: "start" | "center" | "auto" } | null>(null);
  useEffect(() => {
    const req = pendingScroll.current;
    if (!req) return;
    const idx = Math.max(0, Math.min(sourceLines.length - 1, req.lineNumber - 1));
    const rowIdx = lineToRow[idx];
    if (rowIdx >= 0) {
      pendingScroll.current = null;
      scrollToRowIndex(rowIdx, req.align);
    }
  }, [sourceLines.length, lineToRow, scrollToRowIndex]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, align = "center") => {
        const idx = Math.max(0, Math.min(sourceLines.length - 1, lineNumber - 1));
        const rowIdx = lineToRow[idx];
        if (rowIdx >= 0) {
          pendingScroll.current = null;
          scrollToRowIndex(rowIdx, align);
        } else {
          const sep = separators.find((s) => idx >= s.fromIdx && idx <= s.toIdx);
          if (sep) {
            const sepRow = rows[sep.rowIndex];
            if (sepRow?.type === "separator") {
              pendingScroll.current = { lineNumber, align };
              onExpandHunk(sepRow.gapIndex, "all");
            } else {
              scrollToRowIndex(sep.rowIndex, align);
            }
          }
        }
      },
      setSelectedLines: (range) => setSelection(range),
      openSearch: () => {
        find.openSearch();
      },
      getRuler,
    }),
    [sourceLines.length, lineToRow, separators, rows, scrollToRowIndex, onExpandHunk, getRuler, find.openSearch],
  );

  // React Compiler rule: drain virtualizer inside hook
  const dynamicTotalSize = virtualDynamic ? virtualizer.getTotalSize() : 0;
  const virtualItems = virtualDynamic ? virtualizer.getVirtualItems() : [];
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el && virtualDynamic) virtualizer.measureElement(el);
    },
    [virtualDynamic, virtualizer],
  );

  const totalSize = directMode ? 0 : blockWindow ? blockWindow.totalSize : dynamicTotalSize;
  const blockOffsetY = blockWindow ? blockWindow.offsetY : 0;

  const activeSlice: { key: number | string | bigint; index: number; start: number }[] = directMode
    ? (() => {
        const out: { key: number; index: number; start: number }[] = [];
        for (let i = 0; i < rows.length; i++) {
          out.push({ key: i, index: i, start: 0 });
        }
        return out;
      })()
    : blockWindow
      ? (() => {
          const out: { key: number; index: number; start: number }[] = [];
          for (let i = blockWindow.startIndex; i <= blockWindow.endIndex; i++) {
            out.push({ key: i, index: i, start: 0 });
          }
          return out;
        })()
      : virtualItems;

  // Advance tokenizer through the max mounted line index
  const maxLineIdx = collectMaxFluidLineIndex(rows, activeSlice);
  if (maxLineIdx >= 0) tokenizer.ensureRange(maxLineIdx + 15);

  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;

  const visibleRows = activeSlice.map((vi) => {
    const row = rows[vi.index];
    if (row.type === "separator") {
      return { type: "separator" as const, key: vi.key, index: vi.index, start: vi.start, row };
    }
    const text = tokenizer.getLine(row.lineIndex);
    const runs = tokenizer.getLineRuns(row.lineIndex);
    const searchMarks = findResults?.byLine.get(row.lineIndex);
    const currentSearch =
      activeMatch && activeMatch.lineIndex === row.lineIndex ? ([activeMatch.start, activeMatch.end] as const) : null;
    return {
      type: "line" as const,
      key: vi.key,
      index: vi.index,
      start: vi.start,
      lineNumber: row.lineNumber,
      kind: row.kind,
      text,
      runs,
      searchMarks,
      currentSearch,
      selected: selection !== null && row.lineNumber >= selLo && row.lineNumber <= selHi,
      annotations: annotationMap.get(row.lineNumber) ?? EMPTY_ANNOTATIONS,
    };
  });

  const digits = Math.max(3, String(Math.max(1, sourceLines.length)).length);
  const diffSide = side === "old" ? ("deletions" as const) : ("additions" as const);

  const selectLine = useCallback(
    (lineNumber: number, shiftKey: boolean) => {
      const next = computeNextFluidSelection(lineNumber, diffSide, shiftKey, anchorLine.current);
      if (!shiftKey) anchorLine.current = lineNumber;
      setSelection(next);
    },
    [diffSide],
  );

  const onCommentClick = useCallback(
    (lineNumber: number) => {
      if (!onGutterUtilityClick) return;
      const range: SelectedLineRange =
        selection && lineNumber >= selLo && lineNumber <= selHi
          ? { start: selLo, end: selHi, side: "additions", endSide: "additions" }
          : { start: lineNumber, end: lineNumber, side: "additions", endSide: "additions" };
      onGutterUtilityClick(range);
    },
    [onGutterUtilityClick, selection, selLo, selHi],
  );

  const onCodeClick = useCallback(
    (lineNumber: number, e: ReactMouseEvent<HTMLElement>) => {
      if (!onTokenClick || !(e.metaKey || e.ctrlKey || e.altKey)) return;
      const target = e.target as Element | null;
      const tokenEl = target?.closest<HTMLElement>("[data-char]");
      const tokenText = tokenEl?.textContent?.trim() ?? "";
      if (tokenEl && tokenText) {
        const lineEl = tokenEl.closest<HTMLElement>("[data-line]");
        const charOffset = resolveTokenCharOffset(tokenEl, lineEl, e.clientX, e.clientY);
        onTokenClick({ tokenText, lineNumber, charOffset }, e.nativeEvent);
      }
    },
    [onTokenClick],
  );

  // Delegated click handler so `memo(FluidLineRow)` receives zero per-row inline closures
  const onContainerClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null;
      if (!target) return;
      const commentBtn = target.closest<HTMLElement>("[data-comment-line]");
      if (commentBtn) {
        e.stopPropagation();
        const n = Number(commentBtn.dataset.commentLine);
        if (n > 0) onCommentClick(n);
        return;
      }
      const selectBtn = target.closest<HTMLElement>("[data-select-line]");
      if (selectBtn) {
        const n = Number(selectBtn.dataset.selectLine);
        if (n > 0) selectLine(n, e.shiftKey);
        return;
      }
      const lineEl = target.closest<HTMLElement>("[data-line]");
      if (lineEl) {
        const n = Number(lineEl.dataset.line);
        if (n > 0) onCodeClick(n, e);
      }
    },
    [onCommentClick, selectLine, onCodeClick],
  );

  return {
    setScroller,
    listRef,
    totalSize,
    directMode,
    flowMode: !virtualDynamic,
    fixedHeightRows: !dynamicHeight,
    blockOffsetY,
    visibleRows,
    digits,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth: wrap ? "100%" : `max(100%, ${tokenizer.maxLineLength + digits + 10}ch)`,
    measureRow: virtualDynamic ? measureRow : undefined,
    onExpandHunk,
    onContainerClick,
    enableGutterUtility: !!enableGutterUtility,
    findOpen: find.open,
    findFocusSeq: find.focusSeq,
    findOptions: find.options,
    findHistory: find.history,
    findHasSelection: find.hasSelection,
    findInSelection: find.inSelection,
    matchCount: findNav.matchCount,
    activeMatchIdx: findNav.activeIndex,
    invalidRegex: findResults?.invalidRegex ?? false,
    regexError: findResults?.regexError ?? null,
    truncated: findResults?.truncated ?? false,
    overviewTicks: findNav.overviewTicks,
    onFindChange: find.onChange,
    onFindCommitHistory: find.onCommitHistory,
    onFindToggleInSelection: find.onToggleInSelection,
    onFindStep: findNav.onStep,
    onFindJump: findNav.onJumpToMatch,
    onFindClose: find.onClose,
  };
}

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

import { usePreferences } from "@/lib/state/preferences";
import type { computeInlineDiff } from "@/lib/syntax";

import { useFindNavigation, useFindState } from "../find-bar/use-viewer-find";
import { useStickyLines } from "../sticky-lines";
import { CHUNKED_DIRECT_THRESHOLD, remeasureVirtualizer, scrollToDirectRow, useBlockWindow } from "../use-block-window";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import { resolveTokenCharOffset } from "../viewport-code/libs";
import {
  applyHunkExpansion,
  buildDiffOverviewMarkers,
  buildDiffRows,
  collectMaxDiffLineIndices,
  computeDiffCommentRange,
  computeDiffMaxLineNum,
  computeDiffMinWidth,
  computeNextDiffSelection,
  EXPANSION_STEP,
  findInDiffRows,
  findRowForLine,
  indexDiffAnnotations,
} from "./libs";
import { type ActiveSliceItem, buildVisibleDiffRows } from "./row-models";
import type { DiffLineSelection, DiffSide, HunkExpansion, ViewportDiffProps } from "./types";

const EMPTY_NUMS: readonly number[] = Object.freeze([]);
const SEPARATOR_HEIGHT = 28;
const EMPTY_LINES: readonly string[] = Object.freeze([]);

export function useService({
  diff,
  diffStyle,
  wrap,
  lineHeight,
  lineDiffType,
  diffIndicators,
  handleRef,
  scrollerRef,
  selectedLines,
  onLineSelected,
  enableGutterUtility,
  onGutterUtilityClick,
  annotations,
  onTokenClick,
  expandedHunks,
  onExpandHunk,
  onHasExpandedChange,
  onHydrate,
  hydrating,
}: ViewportDiffProps) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      setScrollEl(el);
      scrollerRef?.(el);
    },
    [scrollerRef],
  );

  // Two viewport tokenizers (old & new) reading diff line arrays directly with zero join/re-split copies
  const oldTokenizer = useViewportTokenizer(diff.deletionLines, diff.prevName ?? diff.name, 0);
  const newTokenizer = useViewportTokenizer(diff.additionLines, diff.name, 0);

  // Local per-diff state resets automatically when `diff` identity changes across kept-mounted switches
  const [localExpanded, setLocalExpanded] = useState<Record<number, HunkExpansion>>({});
  const [selectSide, setSelectSide] = useState<DiffSide | null>(null);
  const [diffFor, setDiffFor] = useState(diff);
  if (diffFor !== diff) {
    setDiffFor(diff);
    setLocalExpanded({});
    setSelectSide(null);
  }
  const activeExpanded = expandedHunks ?? localExpanded;
  const hasExpanded = Object.keys(activeExpanded).length > 0;
  useEffect(() => {
    onHasExpandedChange?.(hasExpanded);
  }, [hasExpanded, onHasExpandedChange]);
  const collapseAllHunks = useCallback(() => {
    setLocalExpanded({});
  }, []);

  const pendingExpand = useRef<{ gapIndex: number; direction: "up" | "down" | "all"; count: number } | null>(null);

  const expandHunk = useCallback(
    (gapIndex: number, direction: "up" | "down" | "all", count = EXPANSION_STEP) => {
      if (diff.isPartial && onHydrate) {
        pendingExpand.current = { gapIndex, direction, count };
        void onHydrate();
        return;
      }
      if (onExpandHunk) {
        onExpandHunk(gapIndex, direction, count);
      } else {
        setLocalExpanded((prev) => applyHunkExpansion(prev, gapIndex, direction, count));
      }
    },
    [diff.isPartial, onHydrate, onExpandHunk],
  );

  // Apply deferred expansion once a partial diff finishes hydrating into a full diff
  useEffect(() => {
    if (diff.isPartial || !pendingExpand.current) return;
    const req = pendingExpand.current;
    pendingExpand.current = null;
    if (onExpandHunk) {
      onExpandHunk(req.gapIndex, req.direction, req.count);
    } else {
      setLocalExpanded((prev) => applyHunkExpansion(prev, req.gapIndex, req.direction, req.count));
    }
  }, [diff.isPartial, onExpandHunk]);

  const rows = useMemo(
    () => buildDiffRows(diff, diffStyle, activeExpanded, !!onHydrate),
    [diff, diffStyle, activeExpanded, onHydrate],
  );

  const { delAnnotations, addAnnotations } = useMemo(() => indexDiffAnnotations(annotations), [annotations]);

  const hasAnnotations = delAnnotations.size > 0 || addAnnotations.size > 0;
  const dynamicHeight = wrap || hasAnnotations;
  // Diffs up to 4,000 rows render directly in native HTML flow (50-row `content-visibility: auto` chunks)
  const directMode = rows.length <= CHUNKED_DIRECT_THRESHOLD;
  const virtualDynamic = !directMode && dynamicHeight;

  const [localSelection, setLocalSelection] = useState<DiffLineSelection | null>(selectedLines ?? null);
  const selection = selectedLines !== undefined ? selectedLines : localSelection;
  const anchor = useRef<{ diff: typeof diff; lineNumber: number; side: DiffSide } | null>(null);

  const onCellMouseDown = useCallback((side: DiffSide) => {
    setSelectSide(side);
  }, []);

  const hasSelection = selection !== null;
  const find = useFindState(diff, scrollEl, hasSelection);
  const findSel = useMemo(
    () =>
      find.inSelection && selection
        ? { start: selection.start, end: selection.end, side: (selection.side ?? "additions") as DiffSide }
        : null,
    [find.inSelection, selection],
  );
  const findResults = useMemo(
    () =>
      find.open && find.options.query
        ? findInDiffRows(rows, oldTokenizer.lines, newTokenizer.lines, find.options, findSel)
        : null,
    [find.open, find.options, rows, oldTokenizer, newTokenizer, findSel],
  );
  const matchRows = useMemo(
    () => (findResults ? findResults.matches.map((m) => m.rowIndex) : EMPTY_NUMS),
    [findResults],
  );

  const fixedRowHeights = useMemo(
    () =>
      directMode || dynamicHeight ? null : rows.map((r) => (r.type === "separator" ? SEPARATOR_HEIGHT : lineHeight)),
    [directMode, dynamicHeight, rows, lineHeight],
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure virtual rows when diff or layout metrics change
  useEffect(() => {
    if (virtualDynamic) remeasureVirtualizer(virtualizer, scrollEl);
  }, [virtualDynamic, diff, rows, wrap, lineHeight, diffStyle, hasAnnotations, scrollEl]);

  const blockScrollToIndex = blockWindow?.scrollToIndex;
  const scrollToRowIndex = useCallback(
    (idx: number, align: "start" | "center" | "auto" = "center") => {
      if (directMode) {
        scrollToDirectRow(scrollEl, idx, align);
      } else if (blockScrollToIndex) {
        blockScrollToIndex(idx, align);
      } else {
        virtualizer.scrollToIndex(idx, { align });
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

  const pendingScroll = useRef<{ lineNumber: number; side: DiffSide; align: "start" | "center" | "auto" } | null>(null);
  useEffect(() => {
    if (!pendingScroll.current) return;
    const req = pendingScroll.current;
    const hit = findRowForLine(rows, req.lineNumber, req.side);
    if (hit && "rowIndex" in hit) {
      pendingScroll.current = null;
      scrollToRowIndex(hit.rowIndex, req.align);
    }
  }, [rows, scrollToRowIndex]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, side = "additions", align = "center") => {
        const hit = findRowForLine(rows, lineNumber, side);
        if (!hit) return;
        if ("rowIndex" in hit) {
          scrollToRowIndex(hit.rowIndex, align);
        } else {
          pendingScroll.current = { lineNumber, side, align };
          expandHunk(hit.gapIndex, "all");
        }
      },
      setSelectedLines: (range) => {
        setLocalSelection(range);
        onLineSelected?.(range);
      },
      clearSelectedLines: () => {
        setLocalSelection(null);
      },
      openSearch: () => {
        find.openSearch();
      },
      expandHunk,
      collapseAllHunks,
    }),
    [rows, scrollToRowIndex, onLineSelected, expandHunk, collapseAllHunks, find.openSearch],
  );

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

  const activeSlice: ActiveSliceItem[] = directMode
    ? Array.from({ length: rows.length }, (_, i) => ({ key: i, index: i, start: 0 }))
    : blockWindow
      ? Array.from({ length: blockWindow.endIndex - blockWindow.startIndex + 1 }, (_, k) => {
          const i = blockWindow.startIndex + k;
          return { key: i, index: i, start: 0 };
        })
      : virtualItems;

  const { maxOldIdx, maxNewIdx } = collectMaxDiffLineIndices(rows, activeSlice);
  if (maxOldIdx >= 0) oldTokenizer.ensureRange(maxOldIdx + 15);
  if (maxNewIdx >= 0) newTokenizer.ensureRange(maxNewIdx + 15);

  // Cache inline word/char diffs per (oldIdx, newIdx) for the active diff & mode
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset cache when diff or lineDiffType changes
  const inlineDiffCache = useMemo(() => new Map<string, ReturnType<typeof computeInlineDiff>>(), [diff, lineDiffType]);

  const visibleRows = buildVisibleDiffRows({
    activeSlice,
    rows,
    oldTokenizer,
    newTokenizer,
    lineDiffType,
    inlineDiffCache,
    selection,
    findByRowSide: findResults?.byRowSide,
    activeMatch,
    delAnnotations,
    addAnnotations,
  });

  const digits = Math.max(3, String(computeDiffMaxLineNum(diff)).length);

  const selectLine = useCallback(
    (lineNumber: number, side: DiffSide, shiftKey: boolean) => {
      const cur = anchor.current?.diff === diff ? anchor.current : null;
      const next = computeNextDiffSelection(lineNumber, side, shiftKey, cur);
      if (!shiftKey) anchor.current = { diff, lineNumber, side };
      setLocalSelection(next);
      onLineSelected?.(next);
    },
    [diff, onLineSelected],
  );

  const onCommentClick = useCallback(
    (lineNumber: number, side: DiffSide) => {
      if (!onGutterUtilityClick) return;
      onGutterUtilityClick(computeDiffCommentRange(lineNumber, side, selection));
    },
    [onGutterUtilityClick, selection],
  );

  const onCodeCellClick = useCallback(
    (lineNumber: number, side: DiffSide, e: ReactMouseEvent<HTMLDivElement>) => {
      if (!onTokenClick || !(e.metaKey || e.ctrlKey || e.altKey)) return;
      const target = e.target as Element | null;
      const tokenEl = target?.closest<HTMLElement>("[data-char]");
      const tokenText = tokenEl?.textContent?.trim() ?? "";
      if (tokenEl && tokenText) {
        const lineEl = tokenEl.closest<HTMLElement>("[data-line], .alder-diff-code");
        const charOffset = resolveTokenCharOffset(tokenEl, lineEl, e.clientX, e.clientY);
        onTokenClick({ tokenText, lineNumber, charOffset, side }, e.nativeEvent);
      }
    },
    [onTokenClick],
  );

  const onContainerClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null;
      if (!target) return;
      const commentBtn = target.closest<HTMLElement>("[data-comment-line]");
      if (commentBtn) {
        e.stopPropagation();
        const line = Number(commentBtn.dataset.commentLine);
        const side = commentBtn.dataset.commentSide as DiffSide | undefined;
        if (line > 0 && side) onCommentClick(line, side);
        return;
      }
      const selectBtn = target.closest<HTMLElement>("[data-select-line]");
      if (selectBtn) {
        const line = Number(selectBtn.dataset.selectLine);
        const side = selectBtn.dataset.selectSide as DiffSide | undefined;
        if (line > 0 && side) selectLine(line, side, e.shiftKey);
        return;
      }
      const cellEl = target.closest<HTMLElement>("[data-line][data-side]");
      if (cellEl) {
        const line = Number(cellEl.dataset.line);
        const side = cellEl.dataset.side as DiffSide | undefined;
        if (line > 0 && side) onCodeCellClick(line, side, e);
      }
    },
    [onCommentClick, selectLine, onCodeCellClick],
  );

  const onContainerMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null;
      const cellEl = target?.closest<HTMLElement>("[data-split-side]");
      const side = cellEl?.dataset.splitSide as DiffSide | undefined;
      if (side) onCellMouseDown(side);
    },
    [onCellMouseDown],
  );

  const overviewMarkers = useMemo(
    () => buildDiffOverviewMarkers(rows, delAnnotations, addAnnotations),
    [rows, delAnnotations, addAnnotations],
  );
  const onJumpOverviewRow = useCallback((rowIndex: number) => scrollToRowIndex(rowIndex, "center"), [scrollToRowIndex]);

  const stickyEnabled = usePreferences((s) => s.stickyLines);
  const stickyScopes = useStickyLines({
    lines: stickyEnabled ? newTokenizer.lines : EMPTY_LINES,
    path: diff.name,
    enabled: stickyEnabled,
    scrollEl,
    resolveTopLine: (scrollTop) => {
      if (scrollTop <= 4 || rows.length === 0) return 1;
      let startIdx = Math.min(rows.length - 1, Math.max(0, Math.floor((scrollTop - 4) / lineHeight)));
      if (virtualDynamic) {
        const hit = virtualizer.getVirtualItems().find((v) => v.end > scrollTop + 4);
        if (hit) startIdx = hit.index;
      }
      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (r.type === "separator") return r.newRange[0];
        if (r.type === "unified") {
          if (r.newLine !== null) return r.newLine;
        } else if (r.right) {
          return r.right.lineNumber;
        }
      }
      return 0;
    },
  });
  const onJumpStickyLine = useCallback(
    (lineNumber: number) => {
      const hit = findRowForLine(rows, lineNumber, "additions");
      if (!hit) return;
      if ("rowIndex" in hit) {
        scrollToRowIndex(hit.rowIndex, "start");
        const parentCount = stickyScopes.findIndex((s) => s.startLine === lineNumber);
        if (scrollEl && parentCount > 0) {
          const stickyRowHeight = Math.max(20, Math.min(lineHeight, 24));
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - parentCount * stickyRowHeight);
        }
      } else {
        pendingScroll.current = { lineNumber, side: "additions", align: "start" };
        expandHunk(hit.gapIndex, "all");
      }
    },
    [rows, scrollToRowIndex, stickyScopes, scrollEl, lineHeight, expandHunk],
  );

  const stableMaxChars = Math.max(oldTokenizer.maxLineLength, newTokenizer.maxLineLength);
  const contentMinWidth = computeDiffMinWidth(wrap, diffStyle, stableMaxChars, digits);

  return {
    setScroller,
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
    contentMinWidth,
    measureRow: virtualDynamic ? measureRow : undefined,
    expandHunk,
    hydrating: !!hydrating,
    selectSide,
    onContainerClick,
    onContainerMouseDown,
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
    overviewMarkers,
    onJumpOverviewRow,
    stickyScopes,
    onJumpStickyLine,
    onFindChange: find.onChange,
    onFindCommitHistory: find.onCommitHistory,
    onFindToggleInSelection: find.onToggleInSelection,
    onFindStep: findNav.onStep,
    onFindJump: findNav.onJumpToMatch,
    onFindClose: find.onClose,
  };
}

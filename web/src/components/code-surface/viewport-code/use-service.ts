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

import { findInLines } from "../find-bar/libs";
import { useFindNavigation, useFindState } from "../find-bar/use-viewer-find";
import { useStickyLines } from "../sticky-lines";
import { CHUNKED_DIRECT_THRESHOLD, remeasureVirtualizer, scrollToDirectRow, useBlockWindow } from "../use-block-window";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import {
  buildCodeOverviewMarkers,
  computeCodeCommentRange,
  computeCodeMetrics,
  computeNextCodeSelection,
  resolveClickedCharacterOffset,
  resolveTokenCharOffset,
} from "./libs";
import type { LineSelection, ViewportCodeProps } from "./types";

const EMPTY_NUMS: readonly number[] = Object.freeze([]);
const EMPTY_LINES: readonly string[] = Object.freeze([]);

export function useService({
  code,
  path,
  wrap,
  lineHeight,
  handleRef,
  scrollerRef,
  gutterDiff,
  onGutterDiffClick,
  selectedLines,
  onLineSelected,
  onLineEnter,
  onLineLeave,
  onTokenClick,
  onCodeClick,
  enableGutterUtility,
  onGutterUtilityClick,
  annotatedLines,
}: ViewportCodeProps) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      setScrollEl(el);
      scrollerRef?.(el);
    },
    [scrollerRef],
  );

  // Synchronous `@pierre/highlights` viewport tokenizer; initialLines=0 defers tokenization to ensureRange below
  const tokenizer = useViewportTokenizer(code, path, 0);

  const [localSelection, setLocalSelection] = useState<LineSelection | null>(selectedLines ?? null);
  const selection = selectedLines !== undefined ? selectedLines : localSelection;
  const anchorLine = useRef<{ path: string; line: number } | null>(null);

  // In-file ⌘F search (shared query/flags/history, selection seeding, Find in Selection, overview ruler)
  const hasSelection = selection !== null;
  const find = useFindState(path, scrollEl, hasSelection);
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
  const matchRows = useMemo(
    () => (findResults ? findResults.matches.map((m) => m.lineIndex) : EMPTY_NUMS),
    [findResults],
  );

  const hasAnnotations = !!annotatedLines && annotatedLines.size > 0;
  const dynamicHeight = wrap || hasAnnotations;
  // Render files up to 4,000 lines directly in native HTML flow (50-line `content-visibility: auto` chunks)
  // regardless of `wrap` or comments: zero scroll listeners, zero React work on scroll, zero GPU layer thrashing.
  const directMode = tokenizer.lineCount <= CHUNKED_DIRECT_THRESHOLD;
  const virtualDynamic = !directMode && dynamicHeight;

  // Fixed-height large-file fast path (> 2,000 lines, unwrapped, no comments): quantized 50-row block window
  const blockWindow = useBlockWindow({
    count: tokenizer.lineCount,
    rowHeight: lineHeight,
    scrollEl,
    enabled: !directMode && !dynamicHeight,
    resetKey: path,
    directThreshold: 0,
  });

  // Dynamic-height large-file fallback (> 2,000 lines with wrap ON or inline comments)
  const virtualizer = useVirtualizer({
    count: virtualDynamic ? tokenizer.lineCount : 0,
    getScrollElement: () => scrollEl,
    estimateSize: () => lineHeight,
    overscan: 35,
    useFlushSync: false,
    measureElement: virtualDynamic ? (el) => el.getBoundingClientRect().height : undefined,
  });

  // Re-measure when document, wrap, or row metrics change (re-measures already-mounted DOM nodes too)
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional re-measure when content or row metrics change
  useEffect(() => {
    if (virtualDynamic) remeasureVirtualizer(virtualizer, scrollEl);
  }, [virtualDynamic, path, code, wrap, lineHeight, hasAnnotations, scrollEl]);

  const blockScrollToIndex = blockWindow?.scrollToIndex;
  const scrollToLineIndex = useCallback(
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
    totalRows: tokenizer.lineCount,
    scrollEl,
    lineHeight,
    scrollToRow: scrollToLineIndex,
  });
  const activeMatch = findResults && findNav.matchCount > 0 ? findResults.matches[findNav.activeIndex] : null;

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, align = "center") => {
        if (tokenizer.lineCount === 0) return;
        const idx = Math.max(0, Math.min(tokenizer.lineCount - 1, lineNumber - 1));
        scrollToLineIndex(idx, align);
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
    }),
    [tokenizer.lineCount, scrollToLineIndex, onLineSelected, find.openSearch],
  );

  // React Compiler rule: drain virtualizer outputs inside the hook, never in JSX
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

  // Advance tokenizer through the end of the mounted slice
  const visibleEnd = directMode
    ? tokenizer.lineCount
    : blockWindow
      ? blockWindow.endIndex + 1
      : virtualItems.length > 0
        ? virtualItems[virtualItems.length - 1].index + 1
        : 60;
  tokenizer.ensureRange(visibleEnd + 15);

  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;

  const makeRow = (index: number, start: number, key: number | string | bigint) => {
    const lineNumber = index + 1;
    const text = tokenizer.getLine(index);
    const runs = tokenizer.getLineRuns(index);
    const searchMarks = findResults?.byLine.get(index);
    const currentSearch =
      activeMatch && activeMatch.lineIndex === index ? ([activeMatch.start, activeMatch.end] as const) : null;
    return {
      key,
      index,
      start,
      lineNumber,
      text,
      runs,
      selected: lineNumber >= selLo && lineNumber <= selHi,
      gutterDiff: gutterDiff?.get(lineNumber),
      searchMarks,
      currentSearch,
      hasAnnotation: annotatedLines?.has(lineNumber) ?? false,
    };
  };

  const rows = directMode
    ? (() => {
        const list = [];
        for (let i = 0; i < tokenizer.lineCount; i++) {
          list.push(makeRow(i, i * lineHeight, i));
        }
        return list;
      })()
    : blockWindow
      ? (() => {
          const list = [];
          for (let i = blockWindow.startIndex; i <= blockWindow.endIndex; i++) {
            list.push(makeRow(i, i * lineHeight, i));
          }
          return list;
        })()
      : virtualItems.map((vi) => makeRow(vi.index, vi.start, vi.key));

  const { digits, contentMinWidth } = computeCodeMetrics(tokenizer.lineCount, tokenizer.maxLineLength, wrap);

  const selectLine = useCallback(
    (lineNumber: number, shiftKey: boolean) => {
      const anchor = anchorLine.current?.path === path ? anchorLine.current.line : null;
      const next = computeNextCodeSelection(lineNumber, shiftKey, anchor);
      if (!shiftKey) anchorLine.current = { path, line: lineNumber };
      setLocalSelection(next);
      onLineSelected?.(next);
    },
    [path, onLineSelected],
  );

  const onCommentClick = useCallback(
    (lineNumber: number) => {
      if (!onGutterUtilityClick) return;
      onGutterUtilityClick(computeCodeCommentRange(lineNumber, selection));
    },
    [onGutterUtilityClick, selection],
  );

  const onCodeAreaClick = useCallback(
    (lineNumber: number, lineEl: HTMLElement, e: ReactMouseEvent<HTMLElement>) => {
      const target = e.target as Element | null;
      const tokenEl = target?.closest<HTMLElement>("[data-char]");
      if (tokenEl && (e.metaKey || e.ctrlKey || e.altKey) && onTokenClick) {
        const tokenText = tokenEl.textContent?.trim() ?? "";
        if (tokenText) {
          const charOffset = resolveTokenCharOffset(tokenEl, lineEl, e.clientX, e.clientY);
          onTokenClick({ tokenText, lineNumber, charOffset }, e.nativeEvent);
          return;
        }
      }
      if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && onCodeClick) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          const lineLen = tokenizer.getLine(lineNumber - 1).length;
          const character = resolveClickedCharacterOffset(lineEl, lineLen, e.clientX, e.clientY, sel);
          onCodeClick(lineNumber, character);
        }
      }
    },
    [onTokenClick, onCodeClick, tokenizer],
  );

  // Delegated click / hover handlers on the container so `memo(CodeRow)` gets zero per-row closures
  const onContainerClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null;
      if (!target) return;
      const gutterDiffBtn = target.closest<HTMLElement>("[data-gutter-diff-line]");
      if (gutterDiffBtn && onGutterDiffClick) {
        e.stopPropagation();
        const n = Number(gutterDiffBtn.dataset.gutterDiffLine);
        if (n > 0) {
          const rect = gutterDiffBtn.getBoundingClientRect();
          onGutterDiffClick(n, rect.top);
        }
        return;
      }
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
        if (n > 0) onCodeAreaClick(n, lineEl, e);
      }
    },
    [onGutterDiffClick, onCommentClick, selectLine, onCodeAreaClick],
  );

  const lastHoveredEl = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset cached row element when switching files so reused DOM nodes re-trigger hover
  useEffect(() => {
    lastHoveredEl.current = null;
  }, [path]);

  const onContainerMouseOver = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!onLineEnter) return;
      const target = e.target as Element | null;
      const rowEl = target?.closest<HTMLElement>(".alder-code-row");
      const lineEl = rowEl?.querySelector<HTMLElement>("[data-line]") ?? target?.closest<HTMLElement>("[data-line]");
      if (!lineEl) {
        if (lastHoveredEl.current !== null) {
          lastHoveredEl.current = null;
          onLineLeave?.();
        }
        return;
      }
      if (lineEl === lastHoveredEl.current) return;
      const n = Number(lineEl.dataset.line);
      if (n > 0) {
        lastHoveredEl.current = lineEl;
        onLineEnter({ lineNumber: n, lineElement: lineEl });
      }
    },
    [onLineEnter, onLineLeave],
  );

  const onContainerMouseLeave = useCallback(() => {
    lastHoveredEl.current = null;
    onLineLeave?.();
  }, [onLineLeave]);

  const overviewMarkers = useMemo(
    () => buildCodeOverviewMarkers(gutterDiff, annotatedLines, tokenizer.lineCount),
    [gutterDiff, annotatedLines, tokenizer.lineCount],
  );
  const onJumpOverviewRow = useCallback(
    (rowIndex: number) => scrollToLineIndex(rowIndex, "center"),
    [scrollToLineIndex],
  );
  const stickyEnabled = usePreferences((s) => s.stickyLines);
  const stickyScopes = useStickyLines({
    lines: stickyEnabled ? tokenizer.lines : EMPTY_LINES,
    path,
    enabled: stickyEnabled,
    scrollEl,
    resolveTopLine: (scrollTop) => {
      if (scrollTop <= 4) return 1;
      if (virtualDynamic) {
        const hit = virtualizer.getVirtualItems().find((v) => v.end > scrollTop + 4);
        if (hit) return hit.index + 1;
      }
      return Math.floor((scrollTop - 4) / lineHeight) + 1;
    },
  });
  const onJumpStickyLine = useCallback(
    (lineNumber: number) => {
      scrollToLineIndex(Math.max(0, lineNumber - 1), "start");
      const parentCount = stickyScopes.findIndex((s) => s.startLine === lineNumber);
      if (scrollEl && parentCount > 0) {
        const stickyRowHeight = Math.max(20, Math.min(lineHeight, 24));
        scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - parentCount * stickyRowHeight);
      }
    },
    [scrollToLineIndex, stickyScopes, scrollEl, lineHeight],
  );

  return {
    setScroller,
    totalSize,
    directMode,
    fixedMode: !virtualDynamic,
    fixedHeightRows: !dynamicHeight,
    blockOffsetY,
    rows,
    digits,
    lineHeight,
    wrap,
    contentMinWidth,
    measureRow: virtualDynamic ? measureRow : undefined,
    onContainerClick,
    onContainerMouseOver,
    onContainerMouseLeave,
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
    hasGutterDiffClick: !!onGutterDiffClick,
    onFindChange: find.onChange,
    onFindCommitHistory: find.onCommitHistory,
    onFindToggleInSelection: find.onToggleInSelection,
    onFindStep: findNav.onStep,
    onFindJump: findNav.onJumpToMatch,
    onFindClose: find.onClose,
  };
}

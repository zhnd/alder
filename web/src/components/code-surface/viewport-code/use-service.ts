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

import { type FindOptions, findInLines } from "../find-bar/libs";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import type { LineSelection, ViewportCodeProps } from "./types";

const DEFAULT_FIND: FindOptions = { query: "", matchCase: false, wholeWord: false, regex: false };

export function useService({
  code,
  path,
  wrap,
  lineHeight,
  handleRef,
  scrollerRef,
  gutterDiff,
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

  // One paused Wasm tokenizer per displayed file; initialLines=0 defers tokenization to ensureRange below
  const tokenizer = useViewportTokenizer(code, path, 0);

  const [localSelection, setLocalSelection] = useState<LineSelection | null>(selectedLines ?? null);
  const selection = selectedLines !== undefined ? selectedLines : localSelection;
  const anchorLine = useRef<{ path: string; line: number } | null>(null);

  // In-file ⌘F search
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusSeq, setFindFocusSeq] = useState(0);
  const [findOptions, setFindOptions] = useState<FindOptions>(DEFAULT_FIND);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Reset per-file search cursor when ViewportCode stays mounted across file switches
  const [pathFor, setPathFor] = useState(path);
  if (pathFor !== path) {
    setPathFor(path);
    setActiveMatchIdx(0);
  }

  const findResults = useMemo(
    () => (findOpen && findOptions.query ? findInLines(tokenizer.lines, findOptions) : null),
    [findOpen, findOptions, tokenizer.lines],
  );
  const matchCount = findResults?.matches.length ?? 0;
  const clampedMatchIdx = matchCount > 0 ? ((activeMatchIdx % matchCount) + matchCount) % matchCount : 0;
  const activeMatch = findResults && matchCount > 0 ? findResults.matches[clampedMatchIdx] : null;

  const hasAnnotations = !!annotatedLines && annotatedLines.size > 0;
  const dynamicHeight = wrap || hasAnnotations;

  const virtualizer = useVirtualizer({
    count: tokenizer.lineCount,
    getScrollElement: () => scrollEl,
    estimateSize: () => lineHeight,
    overscan: 10,
    measureElement: dynamicHeight ? (el) => el.getBoundingClientRect().height : undefined,
  });

  // Re-measure when wrap or lineHeight changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional re-measure when row metrics change
  useEffect(() => {
    virtualizer.measure();
  }, [wrap, lineHeight, hasAnnotations]);

  // Scroll to active search hit when query or match index changes
  useEffect(() => {
    if (!activeMatch) return;
    virtualizer.scrollToIndex(activeMatch.lineIndex, { align: "center" });
  }, [activeMatch, virtualizer]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, align = "center") => {
        if (tokenizer.lineCount === 0) return;
        const idx = Math.max(0, Math.min(tokenizer.lineCount - 1, lineNumber - 1));
        virtualizer.scrollToIndex(idx, { align });
      },
      setSelectedLines: (range) => {
        setLocalSelection(range);
        onLineSelected?.(range);
      },
      clearSelectedLines: () => {
        setLocalSelection(null);
      },
      openSearch: () => {
        setFindOpen(true);
        setFindFocusSeq((n) => n + 1);
      },
    }),
    [tokenizer.lineCount, virtualizer, onLineSelected],
  );

  // React Compiler rule: drain virtualizer outputs inside the hook, never in JSX
  const totalSize = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el && dynamicHeight) virtualizer.measureElement(el);
    },
    [dynamicHeight, virtualizer],
  );

  // Advance Wasm tokenizer ONLY through the bottom of the current visible viewport
  const visibleEnd = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index + 1 : 60;
  tokenizer.ensureRange(visibleEnd + 15);

  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;

  let maxChars = 0;
  const rows = virtualItems.map((vi) => {
    const lineNumber = vi.index + 1;
    const text = tokenizer.lines[vi.index] ?? "";
    if (text.length > maxChars) maxChars = text.length;
    const runs = tokenizer.getLineRuns(vi.index);
    const searchMarks = findResults?.byLine.get(vi.index);
    const currentSearch =
      activeMatch && activeMatch.lineIndex === vi.index ? ([activeMatch.start, activeMatch.end] as const) : null;
    return {
      key: vi.key,
      index: vi.index,
      start: vi.start,
      lineNumber,
      text,
      runs,
      selected: lineNumber >= selLo && lineNumber <= selHi,
      gutterDiff: gutterDiff?.get(lineNumber),
      searchMarks,
      currentSearch,
      hasAnnotation: annotatedLines?.has(lineNumber) ?? false,
    };
  });

  const digits = Math.max(3, String(Math.max(1, tokenizer.lineCount)).length);
  const contentMinWidth = wrap ? "100%" : `max(100%, ${maxChars + digits + 10}ch)`;

  const selectLine = (lineNumber: number, shiftKey: boolean) => {
    const anchor = anchorLine.current?.path === path ? anchorLine.current.line : null;
    const next: LineSelection =
      shiftKey && anchor !== null
        ? { start: Math.min(anchor, lineNumber), end: Math.max(anchor, lineNumber) }
        : { start: lineNumber, end: lineNumber };
    if (!shiftKey) anchorLine.current = { path, line: lineNumber };
    setLocalSelection(next);
    onLineSelected?.(next);
  };

  const onCommentClick = (lineNumber: number) => {
    if (!onGutterUtilityClick) return;
    const range: LineSelection =
      selection && lineNumber >= selLo && lineNumber <= selHi
        ? { start: selLo, end: selHi }
        : { start: lineNumber, end: lineNumber };
    onGutterUtilityClick(range);
  };

  const onCodeAreaClick = (lineNumber: number, e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as Element | null;
    const tokenEl = target?.closest<HTMLElement>("[data-char]");
    if (tokenEl && (e.metaKey || e.ctrlKey || e.altKey) && onTokenClick) {
      const tokenText = tokenEl.textContent?.trim() ?? "";
      if (tokenText) {
        onTokenClick({ tokenText, lineNumber }, e.nativeEvent);
        return;
      }
    }
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && onCodeClick) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) onCodeClick(lineNumber);
    }
  };

  const onFindChange = (next: FindOptions) => {
    setFindOptions(next);
    setActiveMatchIdx(0);
  };
  const onFindStep = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    setActiveMatchIdx((i) => (i + delta + matchCount) % matchCount);
  };
  const onFindClose = () => {
    setFindOpen(false);
    scrollEl?.focus();
  };

  return {
    setScroller,
    totalSize,
    rows,
    digits,
    lineHeight,
    wrap,
    contentMinWidth,
    measureRow,
    selectLine,
    onCommentClick,
    onCodeAreaClick,
    onLineEnter,
    onLineLeave,
    enableGutterUtility: !!enableGutterUtility,
    findOpen,
    findFocusSeq,
    findOptions,
    matchCount,
    activeMatchIdx: clampedMatchIdx,
    invalidRegex: findResults?.invalidRegex ?? false,
    truncated: findResults?.truncated ?? false,
    onFindChange,
    onFindStep,
    onFindClose,
  };
}

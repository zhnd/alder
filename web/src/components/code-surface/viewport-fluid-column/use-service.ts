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

import { type FindOptions, findInLines } from "../find-bar/libs";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import { buildFluidColumnRows } from "../viewport-diff/libs";
import type { FluidRuler, ViewportFluidColumnProps } from "./types";

const DEFAULT_FIND: FindOptions = { query: "", matchCase: false, wholeWord: false, regex: false };
const SEPARATOR_HEIGHT = 28;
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

  const annotationMap = useMemo(() => {
    const map = new Map<number, { key: string; annotation: DiffLineAnnotation }[]>();
    if (annotations) {
      let seq = 0;
      for (const annotation of annotations) {
        let list = map.get(annotation.lineNumber);
        if (!list) {
          list = [];
          map.set(annotation.lineNumber, list);
        }
        list.push({ key: `${annotation.side}-${annotation.lineNumber}-${seq++}`, annotation });
      }
    }
    return map;
  }, [annotations]);

  const hasAnnotations = annotationMap.size > 0;
  const dynamicHeight = wrap || hasAnnotations;

  const [selection, setSelection] = useState<SelectedLineRange | null>(null);
  const anchorLine = useRef<number | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findFocusSeq, setFindFocusSeq] = useState(0);
  const [findOptions, setFindOptions] = useState<FindOptions>(DEFAULT_FIND);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const findResults = useMemo(
    () => (findOpen && findOptions.query ? findInLines(tokenizer.lines, findOptions) : null),
    [findOpen, findOptions, tokenizer],
  );
  const matchCount = findResults?.matches.length ?? 0;
  const clampedMatchIdx = matchCount > 0 ? ((activeMatchIdx % matchCount) + matchCount) % matchCount : 0;
  const activeMatch = findResults && matchCount > 0 ? findResults.matches[clampedMatchIdx] : null;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: (index) => (rows[index]?.type === "separator" ? SEPARATOR_HEIGHT : lineHeight),
    overscan: 10,
    measureElement: dynamicHeight ? (el) => el.getBoundingClientRect().height : undefined,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when row metrics change
  useEffect(() => {
    virtualizer.measure();
  }, [wrap, lineHeight, hasAnnotations, rows.length]);

  useEffect(() => {
    if (!activeMatch) return;
    const rowIdx = lineToRow[activeMatch.lineIndex];
    if (rowIdx >= 0) virtualizer.scrollToIndex(rowIdx, { align: "center" });
  }, [activeMatch, lineToRow, virtualizer]);

  const getRuler = useCallback((): FluidRuler | null => {
    const totalLines = sourceLines.length;
    if (totalLines === 0) {
      return { lines: 0, lineTop: () => 0, lineTops: (ps) => new Float64Array(ps.length) };
    }
    const cache = virtualizer.measurementsCache;
    if (rows.length > 0 && cache.length === 0) return null;

    const findSep = (idx: number) => {
      let lo = 0;
      let hi = separators.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const s = separators[mid];
        if (s.toIdx < idx) lo = mid + 1;
        else if (s.fromIdx > idx) hi = mid - 1;
        else return s;
      }
      return undefined;
    };

    const rowStart = (r: number) => (cache[r]?.start ?? r * lineHeight) + PAD_TOP;
    const rowSize = (r: number) => cache[r]?.size ?? (rows[r]?.type === "separator" ? SEPARATOR_HEIGHT : lineHeight);
    const endOfFile = rows.length > 0 ? rowStart(rows.length - 1) + rowSize(rows.length - 1) : PAD_TOP;

    const startOfLine = (idx: number): number => {
      const r = lineToRow[idx];
      if (r >= 0) return rowStart(r);
      const sep = findSep(idx);
      if (sep) {
        const sStart = rowStart(sep.rowIndex);
        const sSize = rowSize(sep.rowIndex);
        const count = sep.toIdx - sep.fromIdx + 1;
        return sStart + ((idx - sep.fromIdx) / count) * sSize;
      }
      return PAD_TOP + idx * lineHeight;
    };

    const lineTop = (i: number): number => {
      if (i >= totalLines) return endOfFile + (i - totalLines) * lineHeight;
      const at = Math.max(0, Math.floor(i));
      const from = startOfLine(at);
      const to = at + 1 < totalLines ? startOfLine(at + 1) : endOfFile;
      return from + (i - at) * (to - from);
    };

    return {
      lines: totalLines,
      lineTop,
      lineTops(positions) {
        const out = new Float64Array(positions.length);
        for (let k = 0; k < positions.length; k++) out[k] = lineTop(positions[k]);
        return out;
      },
    };
  }, [sourceLines.length, rows, lineToRow, separators, lineHeight, virtualizer]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, align = "center") => {
        const idx = Math.max(0, Math.min(sourceLines.length - 1, lineNumber - 1));
        const rowIdx = lineToRow[idx];
        if (rowIdx >= 0) {
          virtualizer.scrollToIndex(rowIdx, { align });
        } else {
          const sep = separators.find((s) => idx >= s.fromIdx && idx <= s.toIdx);
          if (sep) {
            const sepRow = rows[sep.rowIndex];
            if (sepRow?.type === "separator") onExpandHunk(sepRow.gapIndex, "all");
            virtualizer.scrollToIndex(sep.rowIndex, { align });
          }
        }
      },
      setSelectedLines: (range) => setSelection(range),
      openSearch: () => {
        setFindOpen(true);
        setFindFocusSeq((n) => n + 1);
      },
      getRuler,
    }),
    [sourceLines.length, lineToRow, separators, rows, virtualizer, onExpandHunk, getRuler],
  );

  // React Compiler rule: drain virtualizer inside hook
  const totalSize = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el && dynamicHeight) virtualizer.measureElement(el);
    },
    [dynamicHeight, virtualizer],
  );

  // Advance Wasm tokenizer ONLY through the max visible line index
  let maxLineIdx = -1;
  for (const vi of virtualItems) {
    const r = rows[vi.index];
    if (r?.type === "line" && r.lineIndex > maxLineIdx) maxLineIdx = r.lineIndex;
  }
  if (maxLineIdx >= 0) tokenizer.ensureRange(maxLineIdx + 15);

  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;

  let maxChars = 0;
  const visibleRows = virtualItems.map((vi) => {
    const row = rows[vi.index];
    if (row.type === "separator") {
      return { type: "separator" as const, key: vi.key, index: vi.index, start: vi.start, row };
    }
    const text = tokenizer.getLine(row.lineIndex);
    if (text.length > maxChars) maxChars = text.length;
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
      annotations: annotationMap.get(row.lineNumber) ?? [],
    };
  });

  const digits = Math.max(3, String(Math.max(1, sourceLines.length)).length);
  const diffSide = side === "old" ? ("deletions" as const) : ("additions" as const);

  const selectLine = (lineNumber: number, shiftKey: boolean) => {
    const next: SelectedLineRange =
      shiftKey && anchorLine.current !== null
        ? {
            start: Math.min(anchorLine.current, lineNumber),
            end: Math.max(anchorLine.current, lineNumber),
            side: diffSide,
            endSide: diffSide,
          }
        : { start: lineNumber, end: lineNumber, side: diffSide, endSide: diffSide };
    if (!shiftKey) anchorLine.current = lineNumber;
    setSelection(next);
  };

  const onCommentClick = (lineNumber: number) => {
    if (!onGutterUtilityClick) return;
    const range: SelectedLineRange =
      selection && lineNumber >= selLo && lineNumber <= selHi
        ? { start: selLo, end: selHi, side: "additions", endSide: "additions" }
        : { start: lineNumber, end: lineNumber, side: "additions", endSide: "additions" };
    onGutterUtilityClick(range);
  };

  const onCodeClick = (lineNumber: number, e: ReactMouseEvent<HTMLDivElement>) => {
    if (!onTokenClick || !(e.metaKey || e.ctrlKey || e.altKey)) return;
    const target = e.target as Element | null;
    const tokenEl = target?.closest<HTMLElement>("[data-char]");
    const tokenText = tokenEl?.textContent?.trim() ?? "";
    if (tokenText) onTokenClick({ tokenText, lineNumber }, e.nativeEvent);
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
    visibleRows,
    digits,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth: wrap ? "100%" : `max(100%, ${maxChars + digits + 10}ch)`,
    measureRow,
    onExpandHunk,
    selectLine,
    onCommentClick,
    onCodeClick,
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

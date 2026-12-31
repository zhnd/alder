import type { FileDiffMetadata } from "@pierre/diffs";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";

import { computeInlineDiff, type SpanRange, ViewportTokenizer } from "@/lib/syntax";

import { useFindNavigation, useFindState } from "../find-bar/use-viewer-find";
import { remeasureVirtualizer, scrollToDirectRow } from "../use-block-window";
import { applyHunkExpansion, EXPANSION_STEP } from "../viewport-diff/libs";
import type { DiffSide, HunkExpansion } from "../viewport-diff/types";
import { buildMultiRows, collectMaxLineByFile, computeMultiMinWidth, findInMultiRows, findStickyFile } from "./libs";
import type { ViewportMultiDiffProps } from "./types";

const EMPTY_NUMS: readonly number[] = Object.freeze([]);
const EMPTY_RUNS: readonly number[] = Object.freeze([]);
const HEADER_ESTIMATE = 180;
const FILE_HEADER_HEIGHT = 36;
const SEPARATOR_HEIGHT = 28;
const MAX_TOKENIZER_FILES = 6;
const MULTI_DIRECT_THRESHOLD = 500;

type TokenizerEntry = {
  diff: FileDiffMetadata;
  oldTok: ViewportTokenizer;
  newTok: ViewportTokenizer;
};

export function useService({
  files,
  defaultCollapsed = false,
  header,
  diffStyle,
  wrap,
  lineHeight,
  lineDiffType,
  diffIndicators,
  handleRef,
  scrollerRef,
  onHydrateFile,
}: ViewportMultiDiffProps) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      setScrollEl(el);
      scrollerRef?.(el);
    },
    [scrollerRef],
  );

  // Per-file state (collapsed overrides, hydrated full diffs, hunk expansions) resets when `files` changes
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [hydratedMap, setHydratedMap] = useState<Record<string, FileDiffMetadata>>({});
  const [hydratingMap, setHydratingMap] = useState<Record<string, boolean>>({});
  const [expandedMap, setExpandedMap] = useState<Record<string, Record<number, HunkExpansion>>>({});
  const [filesFor, setFilesFor] = useState(files);
  const [maxCharsHighWater, setMaxCharsHighWater] = useState(0);
  if (filesFor !== files) {
    setFilesFor(files);
    setCollapsedMap({});
    setHydratedMap({});
    setHydratingMap({});
    setExpandedMap({});
    setMaxCharsHighWater(0);
  }

  const effectiveFiles = useMemo(() => files.map((f) => hydratedMap[f.name] ?? f), [files, hydratedMap]);

  // Bounded LRU cache of tokenizers (max 12 visible files at once), disposed immediately on eviction/unmount
  const tokCacheRef = useRef<Map<string, TokenizerEntry>>(new Map());
  const disposeAllTokenizers = useCallback(() => {
    for (const entry of tokCacheRef.current.values()) {
      entry.oldTok.dispose();
      entry.newTok.dispose();
    }
    tokCacheRef.current.clear();
  }, []);

  // Dispose cached tokenizers whenever the commit/file list swaps or on unmount
  // biome-ignore lint/correctness/useExhaustiveDependencies: release previous commit's tokenizers on `files` change
  useEffect(() => {
    return () => disposeAllTokenizers();
  }, [files, disposeAllTokenizers]);

  // Re-attach tokenizers after React StrictMode dev cleanup
  useEffect(() => {
    for (const entry of tokCacheRef.current.values()) {
      entry.oldTok.attach();
      entry.newTok.attach();
    }
  }, []);

  const getTokenizers = (diff: FileDiffMetadata): TokenizerEntry => {
    const cache = tokCacheRef.current;
    const existing = cache.get(diff.name);
    if (existing && existing.diff === diff) {
      // Touch LRU order
      cache.delete(diff.name);
      cache.set(diff.name, existing);
      existing.oldTok.attach();
      existing.newTok.attach();
      return existing;
    }
    if (existing) {
      existing.oldTok.dispose();
      existing.newTok.dispose();
      cache.delete(diff.name);
    }
    while (cache.size >= MAX_TOKENIZER_FILES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      const victim = cache.get(oldest);
      victim?.oldTok.dispose();
      victim?.newTok.dispose();
      cache.delete(oldest);
    }
    const oldTok = new ViewportTokenizer(diff.deletionLines, diff.prevName ?? diff.name, 0);
    const newTok = new ViewportTokenizer(diff.additionLines, diff.name, 0);
    const entry: TokenizerEntry = { diff, oldTok, newTok };
    cache.set(diff.name, entry);
    return entry;
  };

  const toggleFile = useCallback(
    (name: string) => {
      setCollapsedMap((prev) => ({ ...prev, [name]: !(prev[name] ?? defaultCollapsed) }));
    },
    [defaultCollapsed],
  );

  const expandHunk = useCallback(
    (fileIndex: number, gapIndex: number, direction: "up" | "down" | "all", count = EXPANSION_STEP) => {
      const file = effectiveFiles[fileIndex];
      if (!file) return;
      if (file.isPartial && onHydrateFile) {
        if (hydratingMap[file.name]) return;
        setHydratingMap((prev) => ({ ...prev, [file.name]: true }));
        void onHydrateFile(file)
          .then((full) => {
            if (!full) return;
            setHydratedMap((prev) => ({ ...prev, [file.name]: full }));
            setExpandedMap((prev) => ({
              ...prev,
              [file.name]: applyHunkExpansion(prev[file.name] ?? {}, gapIndex, direction, count),
            }));
          })
          .finally(() => {
            setHydratingMap((prev) => ({ ...prev, [file.name]: false }));
          });
        return;
      }
      setExpandedMap((prev) => ({
        ...prev,
        [file.name]: applyHunkExpansion(prev[file.name] ?? {}, gapIndex, direction, count),
      }));
    },
    [effectiveFiles, onHydrateFile, hydratingMap],
  );

  // Flatten header + all file headers + expanded diff rows into one list
  const { rows, fileHeaderRow } = useMemo(
    () =>
      buildMultiRows({
        hasHeader: !!header,
        files: effectiveFiles,
        collapsedMap,
        defaultCollapsed,
        diffStyle,
        expandedMap,
        canHydrate: !!onHydrateFile,
      }),
    [header, effectiveFiles, collapsedMap, defaultCollapsed, diffStyle, expandedMap, onHydrateFile],
  );

  // Single-side drag selection in split diff
  const [selectSide, setSelectSide] = useState<DiffSide | null>(null);
  const onCellMouseDown = useCallback((side: DiffSide) => {
    setSelectSide(side);
  }, []);

  // In-commit ⌘F search across currently expanded diff rows
  const find = useFindState(files, scrollEl, false);
  const findResults = useMemo(
    () => (find.open && find.options.query ? findInMultiRows(rows, effectiveFiles, find.options) : null),
    [find.open, find.options, rows, effectiveFiles],
  );
  const matchRows = useMemo(
    () => (findResults ? findResults.matches.map((m) => m.rowIndex) : EMPTY_NUMS),
    [findResults],
  );

  const directMode = rows.length <= MULTI_DIRECT_THRESHOLD && effectiveFiles.length <= MAX_TOKENIZER_FILES;

  const virtualizer = useVirtualizer({
    count: directMode ? 0 : rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: (index) => {
      const r = rows[index];
      if (!r) return lineHeight;
      if (r.type === "header") return HEADER_ESTIMATE;
      if (r.type === "file-header") return FILE_HEADER_HEIGHT;
      if (r.row.type === "separator") return SEPARATOR_HEIGHT;
      return lineHeight;
    },
    overscan: 35,
    useFlushSync: false,
    measureElement: directMode ? undefined : (el) => el.getBoundingClientRect().height,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure virtual rows when files, rows, or layout options change
  useEffect(() => {
    if (!directMode) remeasureVirtualizer(virtualizer, scrollEl);
  }, [directMode, files, rows, wrap, lineHeight, diffStyle, scrollEl]);

  const scrollToRowIndex = useCallback(
    (idx: number, align: "start" | "center" | "auto" = "center") => {
      if (directMode) scrollToDirectRow(scrollEl, idx, align);
      else virtualizer.scrollToIndex(idx, { align });
    },
    [directMode, scrollEl, virtualizer],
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

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToFile: (path) => {
        // Auto-expand if target file was collapsed
        setCollapsedMap((prev) => ((prev[path] ?? defaultCollapsed) ? { ...prev, [path]: false } : prev));
        const idx = fileHeaderRow.get(path);
        if (idx !== undefined) {
          requestAnimationFrame(() => {
            scrollToRowIndex(idx, "start");
          });
        }
      },
      openSearch: () => {
        find.openSearch();
      },
    }),
    [defaultCollapsed, fileHeaderRow, scrollToRowIndex, find.openSearch],
  );

  // React Compiler rule: drain virtualizer outputs inside hook
  const totalSize = directMode ? 0 : virtualizer.getTotalSize();
  const virtualItems = directMode ? [] : virtualizer.getVirtualItems();
  const activeSlice: { key: number | string | bigint; index: number; start: number }[] = directMode
    ? rows.map((r, i) => ({ key: r.key, index: i, start: 0 }))
    : virtualItems;
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (!el || directMode) return;
      // Only measure wrapped rows or the dynamic commit header (row 0); fixed-height diff/separator/file-header rows match estimateSize
      if (wrap || el.dataset.index === "0") {
        virtualizer.measureElement(el);
      }
    },
    [directMode, wrap, virtualizer],
  );

  // Sticky current-file bar: directMode uses native CSS `sticky top-0` on file headers; virtualized mode uses JS bar
  const scrollOffset = directMode ? 0 : (virtualizer.scrollOffset ?? 0);
  const stickyFile = directMode
    ? null
    : findStickyFile(virtualItems, rows, effectiveFiles, scrollOffset, collapsedMap, defaultCollapsed);

  // Advance tokenizers ONLY for files currently mounted
  const maxByFile = collectMaxLineByFile(rows, activeSlice);
  const activeTokenizers = new Map<number, TokenizerEntry>();
  for (const [fi, m] of maxByFile) {
    const diff = effectiveFiles[fi];
    if (!diff) continue;
    const tok = getTokenizers(diff);
    if (m.oldMax >= 0) tok.oldTok.ensureRange(m.oldMax + 15);
    if (m.newMax >= 0) tok.newTok.ensureRange(m.newMax + 15);
    activeTokenizers.set(fi, tok);
  }

  let maxRowChars = 0;
  const visibleRows = activeSlice.map((vi) => {
    const item = rows[vi.index];
    if (item.type === "header") {
      return { type: "header" as const, key: vi.key, index: vi.index, start: vi.start };
    }
    if (item.type === "file-header") {
      return {
        type: "file-header" as const,
        key: vi.key,
        index: vi.index,
        start: vi.start,
        name: item.name,
        prevName: item.prevName,
        add: item.add,
        del: item.del,
        collapsed: item.collapsed,
      };
    }
    const diff = effectiveFiles[item.fileIndex];
    const row = item.row;
    if (row.type === "separator") {
      return {
        type: "separator" as const,
        key: vi.key,
        index: vi.index,
        start: vi.start,
        fileIndex: item.fileIndex,
        hydrating: !!hydratingMap[diff?.name ?? ""],
        row,
      };
    }

    const tok = activeTokenizers.get(item.fileIndex) ?? (diff ? getTokenizers(diff) : null);
    if (row.type === "unified") {
      const isDel = row.kind === "deletion";
      const text = isDel
        ? (tok?.oldTok.getLine(row.oldIdx ?? -1) ?? "")
        : (tok?.newTok.getLine(row.newIdx ?? -1) ?? "");
      if (text.length > maxRowChars) maxRowChars = text.length;
      const runs = isDel
        ? (tok?.oldTok.getLineRuns(row.oldIdx ?? -1) ?? [])
        : (tok?.newTok.getLineRuns(row.newIdx ?? -1) ?? []);
      let diffMarks: SpanRange[] | undefined;
      if (row.pairIdx !== null && lineDiffType !== "none" && tok) {
        if (isDel) {
          diffMarks = computeInlineDiff(text, tok.newTok.getLine(row.pairIdx), lineDiffType).oldRanges;
        } else {
          diffMarks = computeInlineDiff(tok.oldTok.getLine(row.pairIdx), text, lineDiffType).newRanges;
        }
      }
      const side: DiffSide = isDel ? "deletions" : "additions";
      const searchMarks = findResults?.byRowSide.get(`${vi.index}:${side}`);
      const currentSearch =
        activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === side
          ? ([activeMatch.start, activeMatch.end] as const)
          : null;
      return {
        type: "unified" as const,
        key: vi.key,
        index: vi.index,
        start: vi.start,
        kind: row.kind,
        oldLine: row.oldLine,
        newLine: row.newLine,
        text,
        runs,
        diffMarks,
        diffKind: (isDel ? "deletion" : "addition") as "deletion" | "addition",
        searchMarks,
        currentSearch,
      };
    }

    // Split row
    const leftText = row.left && tok ? tok.oldTok.getLine(row.left.lineIndex) : "";
    const rightText = row.right && tok ? tok.newTok.getLine(row.right.lineIndex) : "";
    if (leftText.length > maxRowChars) maxRowChars = leftText.length;
    if (rightText.length > maxRowChars) maxRowChars = rightText.length;
    const leftRuns = row.left && tok ? tok.oldTok.getLineRuns(row.left.lineIndex) : EMPTY_RUNS;
    const rightRuns = row.right && tok ? tok.newTok.getLineRuns(row.right.lineIndex) : EMPTY_RUNS;
    let leftDiffMarks: SpanRange[] | undefined;
    let rightDiffMarks: SpanRange[] | undefined;
    if (row.paired && lineDiffType !== "none") {
      const inline = computeInlineDiff(leftText, rightText, lineDiffType);
      leftDiffMarks = inline.oldRanges;
      rightDiffMarks = inline.newRanges;
    }
    const leftSearchMarks = row.left ? findResults?.byRowSide.get(`${vi.index}:deletions`) : undefined;
    const rightSearchMarks = row.right ? findResults?.byRowSide.get(`${vi.index}:additions`) : undefined;
    const leftCurrentSearch =
      activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === "deletions"
        ? ([activeMatch.start, activeMatch.end] as const)
        : null;
    const rightCurrentSearch =
      activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === "additions"
        ? ([activeMatch.start, activeMatch.end] as const)
        : null;

    return {
      type: "split" as const,
      key: vi.key,
      index: vi.index,
      start: vi.start,
      left: row.left
        ? {
            ...row.left,
            text: leftText,
            runs: leftRuns,
            diffMarks: leftDiffMarks,
            searchMarks: leftSearchMarks,
            currentSearch: leftCurrentSearch,
          }
        : null,
      right: row.right
        ? {
            ...row.right,
            text: rightText,
            runs: rightRuns,
            diffMarks: rightDiffMarks,
            searchMarks: rightSearchMarks,
            currentSearch: rightCurrentSearch,
          }
        : null,
    };
  });

  const stableMaxChars = Math.max(maxCharsHighWater, maxRowChars);
  useLayoutEffect(() => {
    if (maxRowChars > maxCharsHighWater) {
      setMaxCharsHighWater(maxRowChars);
    }
  }, [maxRowChars, maxCharsHighWater]);
  const contentMinWidth = computeMultiMinWidth(wrap, diffStyle, stableMaxChars);

  return {
    setScroller,
    directMode,
    totalSize,
    visibleRows,
    stickyFile,
    selectSide,
    onCellMouseDown,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth,
    measureRow,
    toggleFile,
    expandHunk,
    findOpen: find.open,
    findFocusSeq: find.focusSeq,
    findOptions: find.options,
    findHistory: find.history,
    matchCount: findNav.matchCount,
    activeMatchIdx: findNav.activeIndex,
    invalidRegex: findResults?.invalidRegex ?? false,
    regexError: findResults?.regexError ?? null,
    truncated: findResults?.truncated ?? false,
    overviewTicks: findNav.overviewTicks,
    onFindChange: find.onChange,
    onFindCommitHistory: find.onCommitHistory,
    onFindStep: findNav.onStep,
    onFindJump: findNav.onJumpToMatch,
    onFindClose: find.onClose,
  };
}

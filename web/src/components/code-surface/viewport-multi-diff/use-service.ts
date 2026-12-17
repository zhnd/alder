import type { FileDiffMetadata } from "@pierre/diffs";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { computeInlineDiff, type SpanRange, ViewportTokenizer } from "@/lib/syntax";

import { type FindOptions, findInLines } from "../find-bar/libs";
import { applyHunkExpansion, buildDiffRows, EXPANSION_STEP } from "../viewport-diff/libs";
import type { DiffDisplayRow, DiffSide, HunkExpansion } from "../viewport-diff/types";
import type { ViewportMultiDiffProps } from "./types";

const DEFAULT_FIND: FindOptions = { query: "", matchCase: false, wholeWord: false, regex: false };
const HEADER_ESTIMATE = 180;
const FILE_HEADER_HEIGHT = 36;
const SEPARATOR_HEIGHT = 28;
const MAX_TOKENIZER_FILES = 6;

type MultiRow =
  | { type: "header"; key: string }
  | {
      type: "file-header";
      key: string;
      fileIndex: number;
      name: string;
      prevName?: string;
      add: number;
      del: number;
      collapsed: boolean;
    }
  | { type: "diff"; key: string; fileIndex: number; row: DiffDisplayRow };

type TokenizerEntry = {
  diff: FileDiffMetadata;
  oldTok: ViewportTokenizer;
  newTok: ViewportTokenizer;
};

type MultiFindMatch = {
  rowIndex: number;
  side: DiffSide;
  start: number;
  end: number;
};

function fileStats(diff: FileDiffMetadata) {
  let add = 0;
  let del = 0;
  for (const h of diff.hunks) {
    add += h.additionLines;
    del += h.deletionLines;
  }
  return { add, del };
}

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
  if (filesFor !== files) {
    setFilesFor(files);
    setCollapsedMap({});
    setHydratedMap({});
    setHydratingMap({});
    setExpandedMap({});
  }

  const effectiveFiles = useMemo(() => files.map((f) => hydratedMap[f.name] ?? f), [files, hydratedMap]);

  // Bounded LRU cache of paused Wasm tokenizers (max 6 visible files at once), disposed immediately on eviction/unmount
  const tokCacheRef = useRef<Map<string, TokenizerEntry>>(new Map());
  const disposeAllTokenizers = useCallback(() => {
    for (const entry of tokCacheRef.current.values()) {
      entry.oldTok.dispose();
      entry.newTok.dispose();
    }
    tokCacheRef.current.clear();
  }, []);

  useEffect(() => {
    return () => disposeAllTokenizers();
  }, [disposeAllTokenizers]);

  // Re-attach tokenizers after React StrictMode dev cleanup
  const [, setTokEpoch] = useState(0);
  useEffect(() => {
    let reattached = false;
    for (const entry of tokCacheRef.current.values()) {
      if (!entry.oldTok.isAttached) {
        entry.oldTok.attach();
        reattached = true;
      }
      if (!entry.newTok.isAttached) {
        entry.newTok.attach();
        reattached = true;
      }
    }
    if (reattached) setTokEpoch((v) => v + 1);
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
    const entry: TokenizerEntry = {
      diff,
      oldTok: new ViewportTokenizer(diff.deletionLines, diff.prevName ?? diff.name, 0),
      newTok: new ViewportTokenizer(diff.additionLines, diff.name, 0),
    };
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

  // Flatten header + all file headers + expanded diff rows into one virtual list
  const { rows, fileHeaderRow } = useMemo(() => {
    const out: MultiRow[] = [];
    const headerIndex = new Map<string, number>();
    if (header) out.push({ type: "header", key: "commit-header" });
    for (let fi = 0; fi < effectiveFiles.length; fi++) {
      const diff = effectiveFiles[fi];
      const collapsed = collapsedMap[diff.name] ?? defaultCollapsed;
      const { add, del } = fileStats(diff);
      headerIndex.set(diff.name, out.length);
      out.push({
        type: "file-header",
        key: `fh-${fi}-${diff.name}`,
        fileIndex: fi,
        name: diff.name,
        prevName: diff.prevName,
        add,
        del,
        collapsed,
      });
      if (!collapsed) {
        const diffRows = buildDiffRows(diff, diffStyle, expandedMap[diff.name] ?? {}, !!onHydrateFile);
        for (const r of diffRows) {
          out.push({ type: "diff", key: `f${fi}-${r.key}`, fileIndex: fi, row: r });
        }
      }
    }
    return { rows: out, fileHeaderRow: headerIndex };
  }, [header, effectiveFiles, collapsedMap, defaultCollapsed, diffStyle, expandedMap, onHydrateFile]);

  // Single-side drag selection in split diff
  const [selectSide, setSelectSide] = useState<DiffSide | null>(null);
  const onCellMouseDown = useCallback((side: DiffSide) => {
    setSelectSide(side);
  }, []);

  // In-commit ⌘F search across currently expanded diff rows
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusSeq, setFindFocusSeq] = useState(0);
  const [findOptions, setFindOptions] = useState<FindOptions>(DEFAULT_FIND);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const findResults = useMemo(() => {
    if (!findOpen || !findOptions.query) return null;
    const entries: { rowIndex: number; side: DiffSide; text: string }[] = [];
    const strip = (s: string) =>
      s.endsWith("\r\n") ? s.slice(0, -2) : s.endsWith("\n") || s.endsWith("\r") ? s.slice(0, -1) : s;
    for (let i = 0; i < rows.length; i++) {
      const item = rows[i];
      if (item.type !== "diff" || item.row.type === "separator") continue;
      const diff = effectiveFiles[item.fileIndex];
      if (!diff) continue;
      if (item.row.type === "unified") {
        if (item.row.kind === "deletion" && item.row.oldIdx !== null) {
          entries.push({ rowIndex: i, side: "deletions", text: strip(diff.deletionLines[item.row.oldIdx] ?? "") });
        } else if (item.row.newIdx !== null) {
          entries.push({ rowIndex: i, side: "additions", text: strip(diff.additionLines[item.row.newIdx] ?? "") });
        }
      } else {
        if (item.row.left) {
          entries.push({
            rowIndex: i,
            side: "deletions",
            text: strip(diff.deletionLines[item.row.left.lineIndex] ?? ""),
          });
        }
        if (item.row.right) {
          entries.push({
            rowIndex: i,
            side: "additions",
            text: strip(diff.additionLines[item.row.right.lineIndex] ?? ""),
          });
        }
      }
    }
    const res = findInLines(
      entries.map((e) => e.text),
      findOptions,
    );
    const matches: MultiFindMatch[] = [];
    const byRowSide = new Map<string, SpanRange[]>();
    for (const m of res.matches) {
      const entry = entries[m.lineIndex];
      if (!entry) continue;
      matches.push({ rowIndex: entry.rowIndex, side: entry.side, start: m.start, end: m.end });
      const key = `${entry.rowIndex}:${entry.side}`;
      let list = byRowSide.get(key);
      if (!list) {
        list = [];
        byRowSide.set(key, list);
      }
      list.push([m.start, m.end]);
    }
    return { matches, byRowSide, invalidRegex: res.invalidRegex, truncated: res.truncated };
  }, [findOpen, findOptions, rows, effectiveFiles]);

  const matchCount = findResults?.matches.length ?? 0;
  const clampedMatchIdx = matchCount > 0 ? ((activeMatchIdx % matchCount) + matchCount) % matchCount : 0;
  const activeMatch = findResults && matchCount > 0 ? findResults.matches[clampedMatchIdx] : null;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: (index) => {
      const r = rows[index];
      if (!r) return lineHeight;
      if (r.type === "header") return HEADER_ESTIMATE;
      if (r.type === "file-header") return FILE_HEADER_HEIGHT;
      if (r.row.type === "separator") return SEPARATOR_HEIGHT;
      return lineHeight;
    },
    overscan: 10,
    measureElement: (el) => el.getBoundingClientRect().height,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure virtual rows when layout options change
  useEffect(() => {
    virtualizer.measure();
  }, [wrap, lineHeight, diffStyle, rows.length]);

  useEffect(() => {
    if (!activeMatch) return;
    virtualizer.scrollToIndex(activeMatch.rowIndex, { align: "center" });
  }, [activeMatch, virtualizer]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToFile: (path) => {
        // Auto-expand if target file was collapsed
        setCollapsedMap((prev) => ((prev[path] ?? defaultCollapsed) ? { ...prev, [path]: false } : prev));
        const idx = fileHeaderRow.get(path);
        if (idx !== undefined) {
          requestAnimationFrame(() => virtualizer.scrollToIndex(idx, { align: "start" }));
        }
      },
      openSearch: () => {
        setFindOpen(true);
        setFindFocusSeq((n) => n + 1);
      },
    }),
    [defaultCollapsed, fileHeaderRow, virtualizer],
  );

  // React Compiler rule: drain virtualizer outputs inside hook
  const totalSize = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el) virtualizer.measureElement(el);
    },
    [virtualizer],
  );

  // Sticky current-file bar: show when scrolled inside a file's diff rows (below its header)
  const scrollOffset = virtualizer.scrollOffset ?? 0;
  let stickyFile: { name: string; prevName?: string; add: number; del: number; collapsed: boolean } | null = null;
  for (const vi of virtualItems) {
    if (vi.end <= scrollOffset) continue;
    const topItem = rows[vi.index];
    if (topItem?.type === "diff") {
      const f = effectiveFiles[topItem.fileIndex];
      if (f) {
        const { add, del } = fileStats(f);
        stickyFile = {
          name: f.name,
          prevName: f.prevName,
          add,
          del,
          collapsed: collapsedMap[f.name] ?? defaultCollapsed,
        };
      }
    }
    break;
  }

  // Advance tokenizers ONLY for files currently visible in the viewport
  const maxByFile = new Map<number, { oldMax: number; newMax: number }>();
  for (const vi of virtualItems) {
    const item = rows[vi.index];
    if (item?.type !== "diff" || item.row.type === "separator") continue;
    let m = maxByFile.get(item.fileIndex);
    if (!m) {
      m = { oldMax: -1, newMax: -1 };
      maxByFile.set(item.fileIndex, m);
    }
    if (item.row.type === "unified") {
      if (item.row.oldIdx !== null && item.row.oldIdx > m.oldMax) m.oldMax = item.row.oldIdx;
      if (item.row.newIdx !== null && item.row.newIdx > m.newMax) m.newMax = item.row.newIdx;
    } else {
      if (item.row.left && item.row.left.lineIndex > m.oldMax) m.oldMax = item.row.left.lineIndex;
      if (item.row.right && item.row.right.lineIndex > m.newMax) m.newMax = item.row.right.lineIndex;
    }
  }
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
  const visibleRows = virtualItems.map((vi) => {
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
    const leftRuns = row.left && tok ? tok.oldTok.getLineRuns(row.left.lineIndex) : [];
    const rightRuns = row.right && tok ? tok.newTok.getLineRuns(row.right.lineIndex) : [];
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

  const contentMinWidth = wrap
    ? "100%"
    : diffStyle === "split"
      ? `max(100%, ${(maxRowChars + 12) * 2}ch)`
      : `max(100%, ${maxRowChars + 18}ch)`;

  return {
    setScroller,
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

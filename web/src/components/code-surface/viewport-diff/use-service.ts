import type { DiffLineAnnotation } from "@pierre/diffs";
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

import { computeInlineDiff, type SpanRange } from "@/lib/syntax";

import { type FindOptions, findInLines } from "../find-bar/libs";
import { useViewportTokenizer } from "../use-viewport-tokenizer";
import { applyHunkExpansion, buildDiffRows, EXPANSION_STEP, findRowForLine } from "./libs";
import type { DiffDisplayRow, DiffLineSelection, DiffSide, HunkExpansion, ViewportDiffProps } from "./types";

const DEFAULT_FIND: FindOptions = { query: "", matchCase: false, wholeWord: false, regex: false };
const SEPARATOR_HEIGHT = 28;

type DiffFindMatch = {
  rowIndex: number;
  side: DiffSide;
  start: number;
  end: number;
};

function findInDiffRows(
  rows: readonly DiffDisplayRow[],
  oldLines: readonly string[],
  newLines: readonly string[],
  options: FindOptions,
): {
  matches: DiffFindMatch[];
  byRowSide: Map<string, SpanRange[]>;
  invalidRegex: boolean;
  truncated: boolean;
} {
  // Collect searchable texts in row order so FindBar steps top-to-bottom naturally
  const entries: { rowIndex: number; side: DiffSide; text: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.type === "separator") continue;
    if (r.type === "unified") {
      if (r.kind === "deletion" && r.oldIdx !== null) {
        entries.push({ rowIndex: i, side: "deletions", text: oldLines[r.oldIdx] ?? "" });
      } else if (r.newIdx !== null) {
        entries.push({ rowIndex: i, side: "additions", text: newLines[r.newIdx] ?? "" });
      }
    } else {
      if (r.left) entries.push({ rowIndex: i, side: "deletions", text: oldLines[r.left.lineIndex] ?? "" });
      if (r.right) entries.push({ rowIndex: i, side: "additions", text: newLines[r.right.lineIndex] ?? "" });
    }
  }
  const res = findInLines(
    entries.map((e) => e.text),
    options,
  );
  const matches: DiffFindMatch[] = [];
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
}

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
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [diffFor, setDiffFor] = useState(diff);
  if (diffFor !== diff) {
    setDiffFor(diff);
    setLocalExpanded({});
    setSelectSide(null);
    setActiveMatchIdx(0);
  }
  const activeExpanded = expandedHunks ?? localExpanded;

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

  // Index annotations by side + 1-based lineNumber for O(1) lookup per visible row
  const { delAnnotations, addAnnotations } = useMemo(() => {
    const del = new Map<number, { key: string; annotation: DiffLineAnnotation }[]>();
    const add = new Map<number, { key: string; annotation: DiffLineAnnotation }[]>();
    if (annotations) {
      let seq = 0;
      for (const annotation of annotations) {
        const map = annotation.side === "deletions" ? del : add;
        let list = map.get(annotation.lineNumber);
        if (!list) {
          list = [];
          map.set(annotation.lineNumber, list);
        }
        list.push({ key: `${annotation.side}-${annotation.lineNumber}-${seq++}`, annotation });
      }
    }
    return { delAnnotations: del, addAnnotations: add };
  }, [annotations]);

  const hasAnnotations = delAnnotations.size > 0 || addAnnotations.size > 0;
  const dynamicHeight = wrap || hasAnnotations;

  // Selection state
  const [localSelection, setLocalSelection] = useState<DiffLineSelection | null>(selectedLines ?? null);
  const selection = selectedLines !== undefined ? selectedLines : localSelection;
  const anchor = useRef<{ diff: typeof diff; lineNumber: number; side: DiffSide } | null>(null);

  // Single-side drag selection in split diff (disables selection on the opposite column)
  const onCellMouseDown = useCallback((side: DiffSide) => {
    setSelectSide(side);
  }, []);

  // In-diff ⌘F search
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusSeq, setFindFocusSeq] = useState(0);
  const [findOptions, setFindOptions] = useState<FindOptions>(DEFAULT_FIND);

  const findResults = useMemo(
    () =>
      findOpen && findOptions.query ? findInDiffRows(rows, oldTokenizer.lines, newTokenizer.lines, findOptions) : null,
    [findOpen, findOptions, rows, oldTokenizer, newTokenizer],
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure virtual rows when layout metrics change
  useEffect(() => {
    virtualizer.measure();
  }, [wrap, lineHeight, diffStyle, hasAnnotations, rows.length]);

  useEffect(() => {
    if (!activeMatch) return;
    virtualizer.scrollToIndex(activeMatch.rowIndex, { align: "center" });
  }, [activeMatch, virtualizer]);

  // Deferred scroll target when jumping to a line that had to be unfolded first
  const pendingScroll = useRef<{ lineNumber: number; side: DiffSide; align: "start" | "center" | "auto" } | null>(null);
  useEffect(() => {
    if (!pendingScroll.current) return;
    const req = pendingScroll.current;
    const hit = findRowForLine(rows, req.lineNumber, req.side);
    if (hit && "rowIndex" in hit) {
      pendingScroll.current = null;
      virtualizer.scrollToIndex(hit.rowIndex, { align: req.align });
    }
  }, [rows, virtualizer]);

  useImperativeHandle(
    handleRef,
    () => ({
      scrollToLine: (lineNumber, side = "additions", align = "center") => {
        const hit = findRowForLine(rows, lineNumber, side);
        if (!hit) return;
        if ("rowIndex" in hit) {
          virtualizer.scrollToIndex(hit.rowIndex, { align });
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
        setFindOpen(true);
        setFindFocusSeq((n) => n + 1);
      },
      expandHunk,
    }),
    [rows, virtualizer, onLineSelected, expandHunk],
  );

  // React Compiler rule: drain virtualizer outputs inside hook
  const totalSize = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el && dynamicHeight) virtualizer.measureElement(el);
    },
    [dynamicHeight, virtualizer],
  );

  // Advance old & new Wasm tokenizers ONLY through the highest visible line index
  let maxOldIdx = -1;
  let maxNewIdx = -1;
  for (const vi of virtualItems) {
    const r = rows[vi.index];
    if (!r || r.type === "separator") continue;
    if (r.type === "unified") {
      if (r.oldIdx !== null && r.oldIdx > maxOldIdx) maxOldIdx = r.oldIdx;
      if (r.newIdx !== null && r.newIdx > maxNewIdx) maxNewIdx = r.newIdx;
    } else {
      if (r.left && r.left.lineIndex > maxOldIdx) maxOldIdx = r.left.lineIndex;
      if (r.right && r.right.lineIndex > maxNewIdx) maxNewIdx = r.right.lineIndex;
    }
  }
  if (maxOldIdx >= 0) oldTokenizer.ensureRange(maxOldIdx + 15);
  if (maxNewIdx >= 0) newTokenizer.ensureRange(maxNewIdx + 15);

  const selSide = selection?.side ?? "additions";
  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;
  const isSelected = (lineNumber: number | null, side: DiffSide) =>
    selection !== null && lineNumber !== null && selSide === side && lineNumber >= selLo && lineNumber <= selHi;

  // Build render models for ONLY the visible rows (~40–60 items)
  let maxRowChars = 0;
  const visibleRows = virtualItems.map((vi) => {
    const row = rows[vi.index];
    if (row.type === "separator") {
      return { type: "separator" as const, key: vi.key, index: vi.index, start: vi.start, row };
    }

    if (row.type === "unified") {
      const isDel = row.kind === "deletion";
      const text = isDel ? oldTokenizer.getLine(row.oldIdx ?? -1) : newTokenizer.getLine(row.newIdx ?? -1);
      if (text.length > maxRowChars) maxRowChars = text.length;
      const runs = isDel ? oldTokenizer.getLineRuns(row.oldIdx ?? -1) : newTokenizer.getLineRuns(row.newIdx ?? -1);

      let diffMarks: SpanRange[] | undefined;
      if (row.pairIdx !== null && lineDiffType !== "none") {
        if (isDel) {
          const newText = newTokenizer.getLine(row.pairIdx);
          diffMarks = computeInlineDiff(text, newText, lineDiffType).oldRanges;
        } else {
          const oldText = oldTokenizer.getLine(row.pairIdx);
          diffMarks = computeInlineDiff(oldText, text, lineDiffType).newRanges;
        }
      }

      const side: DiffSide = isDel ? "deletions" : "additions";
      const searchMarks = findResults?.byRowSide.get(`${vi.index}:${side}`);
      const currentSearch =
        activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === side
          ? ([activeMatch.start, activeMatch.end] as const)
          : null;

      const rowAnnotations: { key: string; annotation: DiffLineAnnotation }[] = [];
      if (row.oldLine !== null) {
        const list = delAnnotations.get(row.oldLine);
        if (list) rowAnnotations.push(...list);
      }
      if (row.newLine !== null) {
        const list = addAnnotations.get(row.newLine);
        if (list) rowAnnotations.push(...list);
      }

      return {
        type: "unified" as const,
        key: vi.key,
        index: vi.index,
        start: vi.start,
        kind: row.kind,
        oldLine: row.oldLine,
        newLine: row.newLine,
        side,
        text,
        runs,
        diffMarks,
        diffKind: (isDel ? "deletion" : "addition") as "deletion" | "addition",
        searchMarks,
        currentSearch,
        selected: isDel
          ? isSelected(row.oldLine, "deletions")
          : isSelected(row.newLine, "additions") || (row.kind === "context" && isSelected(row.oldLine, "deletions")),
        annotations: rowAnnotations,
      };
    }

    // Split row
    const leftText = row.left ? oldTokenizer.getLine(row.left.lineIndex) : "";
    const rightText = row.right ? newTokenizer.getLine(row.right.lineIndex) : "";
    if (leftText.length > maxRowChars) maxRowChars = leftText.length;
    if (rightText.length > maxRowChars) maxRowChars = rightText.length;

    const leftRuns = row.left ? oldTokenizer.getLineRuns(row.left.lineIndex) : [];
    const rightRuns = row.right ? newTokenizer.getLineRuns(row.right.lineIndex) : [];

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

    const leftAnnotations = row.left ? (delAnnotations.get(row.left.lineNumber) ?? []) : [];
    const rightAnnotations = row.right ? (addAnnotations.get(row.right.lineNumber) ?? []) : [];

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
            selected: isSelected(row.left.lineNumber, "deletions"),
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
            selected: isSelected(row.right.lineNumber, "additions"),
          }
        : null,
      leftAnnotations,
      rightAnnotations,
    };
  });

  const maxLineNum = Math.max(
    1,
    diff.deletionLines.length,
    diff.additionLines.length,
    ...diff.hunks.map((h) => Math.max(h.deletionStart + h.deletionCount, h.additionStart + h.additionCount)),
  );
  const digits = Math.max(3, String(maxLineNum).length);

  const selectLine = (lineNumber: number, side: DiffSide, shiftKey: boolean) => {
    const cur = anchor.current?.diff === diff ? anchor.current : null;
    const next: DiffLineSelection =
      shiftKey && cur && cur.side === side
        ? {
            start: Math.min(cur.lineNumber, lineNumber),
            end: Math.max(cur.lineNumber, lineNumber),
            side,
            endSide: side,
          }
        : { start: lineNumber, end: lineNumber, side, endSide: side };
    if (!shiftKey) anchor.current = { diff, lineNumber, side };
    setLocalSelection(next);
    onLineSelected?.(next);
  };

  const onCommentClick = (lineNumber: number, side: DiffSide) => {
    if (!onGutterUtilityClick) return;
    const range: DiffLineSelection =
      selection && selSide === side && lineNumber >= selLo && lineNumber <= selHi
        ? { start: selLo, end: selHi, side, endSide: side }
        : { start: lineNumber, end: lineNumber, side, endSide: side };
    onGutterUtilityClick(range);
  };

  const onCodeCellClick = (lineNumber: number, side: DiffSide, e: ReactMouseEvent<HTMLDivElement>) => {
    if (!onTokenClick || !(e.metaKey || e.ctrlKey || e.altKey)) return;
    const target = e.target as Element | null;
    const tokenEl = target?.closest<HTMLElement>("[data-char]");
    const tokenText = tokenEl?.textContent?.trim() ?? "";
    if (tokenText) {
      onTokenClick({ tokenText, lineNumber, side }, e.nativeEvent);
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

  // Horizontal content width so long unwrapped lines scroll cleanly even with absolute-positioned virtual rows
  const contentMinWidth = wrap
    ? "100%"
    : diffStyle === "split"
      ? `max(100%, ${(maxRowChars + digits + 8) * 2}ch)`
      : `max(100%, ${maxRowChars + digits * 2 + 12}ch)`;

  return {
    setScroller,
    totalSize,
    visibleRows,
    digits,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth,
    measureRow,
    expandHunk,
    hydrating: !!hydrating,
    selectLine,
    selectSide,
    onCellMouseDown,
    onCommentClick,
    onCodeCellClick,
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

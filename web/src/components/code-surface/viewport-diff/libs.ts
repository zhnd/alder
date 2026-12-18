import type { DiffLineAnnotation, FileDiffMetadata } from "@pierre/diffs";

import type { SpanRange } from "@/lib/syntax";

import {
  computeOverviewMarkers,
  type FindOptions,
  findInLines,
  type OverviewMarker,
  type OverviewMarkerKind,
} from "../find-bar/libs";
import type {
  DiffDisplayRow,
  DiffLineSelection,
  DiffSide,
  FluidDisplayRow,
  HunkExpansion,
  SeparatorRow,
  SplitCell,
} from "./types";

export const EXPANSION_STEP = 20;

/**
 * Join `@pierre/diffs` line arrays (whose entries usually end with `\n`) into a
 * single string guaranteed to have a 1-to-1 line count match with `splitCodeLines`.
 */
export function joinDiffLines(lines: readonly string[]): string {
  if (lines.length === 0) return "";
  let out = "";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const clean = l.endsWith("\r\n") ? l.slice(0, -2) : l.endsWith("\n") || l.endsWith("\r") ? l.slice(0, -1) : l;
    out += `${clean}\n`;
  }
  return out;
}

export function applyHunkExpansion(
  prev: Record<number, HunkExpansion>,
  gapIndex: number,
  direction: "up" | "down" | "all",
  count = EXPANSION_STEP,
): Record<number, HunkExpansion> {
  const cur = prev[gapIndex] ?? { down: 0, up: 0 };
  const next: HunkExpansion =
    direction === "all"
      ? { down: Number.POSITIVE_INFINITY, up: Number.POSITIVE_INFINITY }
      : direction === "down"
        ? { down: cur.down + count, up: cur.up }
        : { down: cur.down, up: cur.up + count };
  return { ...prev, [gapIndex]: next };
}

/**
 * Flatten a `FileDiffMetadata` + `expanded` map into virtualizable display rows
 * for either `split` or `unified` layout. Pure O(visible lines) with zero DOM or
 * syntax work.
 */
export function buildDiffRows(
  diff: FileDiffMetadata,
  diffStyle: "split" | "unified",
  expanded: Record<number, HunkExpansion>,
  canHydrate = false,
): DiffDisplayRow[] {
  const rows: DiffDisplayRow[] = [];
  const hunks = diff.hunks;
  if (hunks.length === 0) return rows;

  const pushContextLine = (oldLine: number, newLine: number, oldIdx: number, newIdx: number) => {
    if (diffStyle === "unified") {
      rows.push({
        type: "unified",
        key: `u-c-${oldLine}-${newLine}`,
        kind: "context",
        oldLine,
        newLine,
        oldIdx,
        newIdx,
        pairIdx: null,
      });
    } else {
      rows.push({
        type: "split",
        key: `s-c-${oldLine}-${newLine}`,
        left: { kind: "context", lineNumber: oldLine, lineIndex: oldIdx },
        right: { kind: "context", lineNumber: newLine, lineIndex: newIdx },
        paired: false,
      });
    }
  };

  const pushGap = (
    gapIndex: number,
    gapCount: number,
    oldStartIdx: number,
    newStartIdx: number,
    oldStartLine: number,
    newStartLine: number,
    canExpandDown: boolean,
    canExpandUp: boolean,
    hunkContext?: string,
  ) => {
    if (gapCount <= 0) return;
    if (diff.isPartial) {
      rows.push({
        type: "separator",
        key: `sep-${gapIndex}`,
        gapIndex,
        remaining: gapCount,
        canExpandDown,
        canExpandUp,
        expandable: canHydrate,
        oldRange: [oldStartLine, oldStartLine + gapCount - 1],
        newRange: [newStartLine, newStartLine + gapCount - 1],
        hunkContext,
      });
      return;
    }

    const exp = expanded[gapIndex];
    const down = Math.min(gapCount, exp?.down ?? 0);
    const up = Math.min(gapCount - down, exp?.up ?? 0);
    const remaining = gapCount - down - up;

    for (let k = 0; k < down; k++) {
      pushContextLine(oldStartLine + k, newStartLine + k, oldStartIdx + k, newStartIdx + k);
    }

    if (remaining > 0) {
      rows.push({
        type: "separator",
        key: `sep-${gapIndex}`,
        gapIndex,
        remaining,
        canExpandDown,
        canExpandUp,
        expandable: true,
        oldRange: [oldStartLine + down, oldStartLine + down + remaining - 1],
        newRange: [newStartLine + down, newStartLine + down + remaining - 1],
        hunkContext,
      });
    }

    const upStart = gapCount - up;
    for (let k = upStart; k < gapCount; k++) {
      pushContextLine(oldStartLine + k, newStartLine + k, oldStartIdx + k, newStartIdx + k);
    }
  };

  let prevOldIdx = 0;
  let prevNewIdx = 0;
  let prevOldEndLine = 1;
  let prevNewEndLine = 1;

  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    if (h.collapsedBefore > 0) {
      const gapOldStart = diff.isPartial ? Math.max(1, h.deletionStart - h.collapsedBefore) : prevOldEndLine;
      const gapNewStart = diff.isPartial ? Math.max(1, h.additionStart - h.collapsedBefore) : prevNewEndLine;
      pushGap(i, h.collapsedBefore, prevOldIdx, prevNewIdx, gapOldStart, gapNewStart, i > 0, true, h.hunkContext);
    }

    let oldLine = h.deletionStart;
    let newLine = h.additionStart;

    for (const seg of h.hunkContent) {
      if (seg.type === "context") {
        for (let k = 0; k < seg.lines; k++) {
          pushContextLine(oldLine + k, newLine + k, seg.deletionLineIndex + k, seg.additionLineIndex + k);
        }
        oldLine += seg.lines;
        newLine += seg.lines;
      } else {
        const dels = seg.deletions;
        const adds = seg.additions;
        const pairedCount = Math.min(dels, adds);

        if (diffStyle === "unified") {
          for (let k = 0; k < dels; k++) {
            rows.push({
              type: "unified",
              key: `u-d-${oldLine + k}-${seg.deletionLineIndex + k}`,
              kind: "deletion",
              oldLine: oldLine + k,
              newLine: null,
              oldIdx: seg.deletionLineIndex + k,
              newIdx: null,
              pairIdx: k < pairedCount ? seg.additionLineIndex + k : null,
            });
          }
          for (let k = 0; k < adds; k++) {
            rows.push({
              type: "unified",
              key: `u-a-${newLine + k}-${seg.additionLineIndex + k}`,
              kind: "addition",
              oldLine: null,
              newLine: newLine + k,
              oldIdx: null,
              newIdx: seg.additionLineIndex + k,
              pairIdx: k < pairedCount ? seg.deletionLineIndex + k : null,
            });
          }
        } else {
          const span = Math.max(dels, adds);
          for (let k = 0; k < span; k++) {
            const left: SplitCell | null =
              k < dels ? { kind: "deletion", lineNumber: oldLine + k, lineIndex: seg.deletionLineIndex + k } : null;
            const right: SplitCell | null =
              k < adds ? { kind: "addition", lineNumber: newLine + k, lineIndex: seg.additionLineIndex + k } : null;
            rows.push({
              type: "split",
              key: `s-m-${i}-${seg.deletionLineIndex}-${seg.additionLineIndex}-${k}`,
              left,
              right,
              paired: left !== null && right !== null,
            });
          }
        }
        oldLine += dels;
        newLine += adds;
      }
    }

    if (!diff.isPartial) {
      prevOldIdx = h.deletionLineIndex + h.deletionCount;
      prevNewIdx = h.additionLineIndex + h.additionCount;
      prevOldEndLine = prevOldIdx + 1;
      prevNewEndLine = prevNewIdx + 1;
    }
  }

  // Trailing collapsed context after the final hunk (only known on full diffs)
  if (!diff.isPartial) {
    const trailing = Math.min(diff.deletionLines.length - prevOldIdx, diff.additionLines.length - prevNewIdx);
    if (trailing > 0) {
      pushGap(hunks.length, trailing, prevOldIdx, prevNewIdx, prevOldEndLine, prevNewEndLine, true, false);
    }
  }

  return rows;
}

/**
 * Locate the virtual row holding `lineNumber` on `side`, or the collapsed
 * separator `gapIndex` containing it if currently folded away.
 */
export function findRowForLine(
  rows: readonly DiffDisplayRow[],
  lineNumber: number,
  side: DiffSide,
): { rowIndex: number } | { gapIndex: number } | null {
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.type === "separator") {
      const [lo, hi] = side === "deletions" ? r.oldRange : r.newRange;
      if (lineNumber >= lo && lineNumber <= hi) return { gapIndex: r.gapIndex };
    } else if (r.type === "unified") {
      const ln = side === "deletions" ? r.oldLine : r.newLine;
      if (ln === lineNumber) return { rowIndex: i };
    } else {
      const cell = side === "deletions" ? r.left : r.right;
      if (cell && cell.lineNumber === lineNumber) return { rowIndex: i };
    }
  }
  return null;
}

export type FluidBlockKind = "add" | "del" | "mod";

export type FluidColumnModel = {
  rows: FluidDisplayRow[];
  /** Maps 0-based file line index -> row index in `rows`, or `-1` if folded inside a separator. */
  lineToRow: Int32Array;
  /** For each separator row, its row index and 0-based `[fromIdx, toIdx]` inclusive file lines. */
  separators: { rowIndex: number; fromIdx: number; toIdx: number }[];
};

/**
 * Build the folded single-column display rows for one side of the Fluid diff
 * layout, using the exact same `gapIndex` numbering (`0..hunks.length`) as
 * `buildDiffRows` so both columns expand in lockstep.
 */
export function buildFluidColumnRows(
  diff: FileDiffMetadata,
  side: "old" | "new",
  blocks: readonly { kind: FluidBlockKind; old: { at: number; count: number }; new: { at: number; count: number } }[],
  expanded: Record<number, HunkExpansion>,
): FluidColumnModel {
  const totalLines = side === "old" ? diff.deletionLines.length : diff.additionLines.length;
  // 0 = context, 1 = addition, 2 = deletion, 3 = modified
  const kindMap = new Uint8Array(totalLines);
  for (const b of blocks) {
    const code = b.kind === "add" ? 1 : b.kind === "del" ? 2 : 3;
    const { at, count } = b[side];
    kindMap.fill(code, at, Math.min(totalLines, at + count));
  }
  const kindOf = (idx: number): "context" | "addition" | "deletion" | "modified" => {
    const c = kindMap[idx];
    return c === 1 ? "addition" : c === 2 ? "deletion" : c === 3 ? "modified" : "context";
  };

  const rows: FluidDisplayRow[] = [];
  const lineToRow = new Int32Array(totalLines).fill(-1);
  const separators: { rowIndex: number; fromIdx: number; toIdx: number }[] = [];

  const pushLine = (idx: number) => {
    lineToRow[idx] = rows.length;
    rows.push({
      type: "line",
      key: `fl-${side}-${idx}`,
      lineNumber: idx + 1,
      lineIndex: idx,
      kind: kindOf(idx),
    });
  };

  const pushGap = (gapIndex: number, startIdx: number, count: number, canExpandDown: boolean, canExpandUp: boolean) => {
    if (count <= 0) return;
    const exp = expanded[gapIndex];
    const down = Math.min(count, exp?.down ?? 0);
    const up = Math.min(count - down, exp?.up ?? 0);
    const remaining = count - down - up;

    for (let k = 0; k < down; k++) pushLine(startIdx + k);
    if (remaining > 0) {
      const fromIdx = startIdx + down;
      const toIdx = fromIdx + remaining - 1;
      const sep: SeparatorRow = {
        type: "separator",
        key: `fl-sep-${side}-${gapIndex}`,
        gapIndex,
        remaining,
        canExpandDown,
        canExpandUp,
        expandable: true,
        oldRange: [fromIdx + 1, toIdx + 1],
        newRange: [fromIdx + 1, toIdx + 1],
      };
      separators.push({ rowIndex: rows.length, fromIdx, toIdx });
      rows.push(sep);
    }
    for (let k = count - up; k < count; k++) pushLine(startIdx + k);
  };

  let cursor = 0;
  for (let i = 0; i < diff.hunks.length; i++) {
    const h = diff.hunks[i];
    const [start, count] = side === "old" ? [h.deletionStart, h.deletionCount] : [h.additionStart, h.additionCount];
    // 0-based first line of this hunk (matching fluid.ts `foldGaps`)
    const hunkStartIdx = count > 0 ? Math.max(0, start - 1) : Math.min(totalLines, start);
    if (hunkStartIdx > cursor) {
      pushGap(i, cursor, hunkStartIdx - cursor, i > 0, true);
    }
    const hunkEndIdx = Math.min(totalLines, hunkStartIdx + count);
    for (let idx = Math.max(cursor, hunkStartIdx); idx < hunkEndIdx; idx++) {
      pushLine(idx);
    }
    cursor = Math.max(cursor, hunkEndIdx);
  }

  if (cursor < totalLines) {
    pushGap(diff.hunks.length, cursor, totalLines - cursor, diff.hunks.length > 0, false);
  }

  return { rows, lineToRow, separators };
}

export type DiffFindMatch = {
  rowIndex: number;
  side: DiffSide;
  start: number;
  end: number;
};

/** Search across expanded diff rows in visual top-to-bottom order for ⌘F. */
export function findInDiffRows(
  rows: readonly DiffDisplayRow[],
  oldLines: readonly string[],
  newLines: readonly string[],
  options: FindOptions,
  selection?: { start: number; end: number; side: DiffSide } | null,
): {
  matches: DiffFindMatch[];
  byRowSide: Map<string, SpanRange[]>;
  invalidRegex: boolean;
  regexError: string | null;
  truncated: boolean;
} {
  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;
  const inRange = (lineNum: number | null, side: DiffSide) =>
    !selection || (lineNum !== null && selection.side === side && lineNum >= selLo && lineNum <= selHi);

  const entries: { rowIndex: number; side: DiffSide; text: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.type === "separator") continue;
    if (r.type === "unified") {
      if (r.kind === "deletion" && r.oldIdx !== null) {
        if (inRange(r.oldLine, "deletions")) {
          entries.push({ rowIndex: i, side: "deletions", text: oldLines[r.oldIdx] ?? "" });
        }
      } else if (r.newIdx !== null) {
        if (inRange(r.newLine, "additions") || (r.kind === "context" && inRange(r.oldLine, "deletions"))) {
          entries.push({ rowIndex: i, side: "additions", text: newLines[r.newIdx] ?? "" });
        }
      }
    } else {
      if (r.left && inRange(r.left.lineNumber, "deletions")) {
        entries.push({ rowIndex: i, side: "deletions", text: oldLines[r.left.lineIndex] ?? "" });
      }
      if (r.right && inRange(r.right.lineNumber, "additions")) {
        entries.push({ rowIndex: i, side: "additions", text: newLines[r.right.lineIndex] ?? "" });
      }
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
  return {
    matches,
    byRowSide,
    invalidRegex: res.invalidRegex,
    regexError: res.regexError,
    truncated: res.truncated,
  };
}

export type DiffAnnotationEntry = { key: string; annotation: DiffLineAnnotation };

/** Index diff annotations by side and 1-based line number for O(1) lookup per visible row. */
export function indexDiffAnnotations(annotations: readonly DiffLineAnnotation[] | undefined): {
  delAnnotations: Map<number, DiffAnnotationEntry[]>;
  addAnnotations: Map<number, DiffAnnotationEntry[]>;
} {
  const delAnnotations = new Map<number, DiffAnnotationEntry[]>();
  const addAnnotations = new Map<number, DiffAnnotationEntry[]>();
  if (!annotations) return { delAnnotations, addAnnotations };
  let seq = 0;
  for (const annotation of annotations) {
    const map = annotation.side === "deletions" ? delAnnotations : addAnnotations;
    let list = map.get(annotation.lineNumber);
    if (!list) {
      list = [];
      map.set(annotation.lineNumber, list);
    }
    list.push({ key: `${annotation.side}-${annotation.lineNumber}-${seq++}`, annotation });
  }
  return { delAnnotations, addAnnotations };
}

/** Find the highest old & new 0-based line indices present in `activeSlice`. */
export function collectMaxDiffLineIndices(
  rows: readonly DiffDisplayRow[],
  activeSlice: readonly { index: number }[],
): { maxOldIdx: number; maxNewIdx: number } {
  let maxOldIdx = -1;
  let maxNewIdx = -1;
  for (const vi of activeSlice) {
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
  return { maxOldIdx, maxNewIdx };
}

/** Compute the maximum line number displayed in either side of a diff (for stable gutter width). */
export function computeDiffMaxLineNum(diff: FileDiffMetadata): number {
  let max = Math.max(1, diff.deletionLines.length, diff.additionLines.length);
  for (const h of diff.hunks) {
    const end = Math.max(h.deletionStart + h.deletionCount, h.additionStart + h.additionCount);
    if (end > max) max = end;
  }
  return max;
}

/** Compute stable CSS `minWidth` for a split or unified diff surface. */
export function computeDiffMinWidth(
  wrap: boolean,
  diffStyle: "split" | "unified",
  maxChars: number,
  digits: number,
): string {
  if (wrap) return "100%";
  return diffStyle === "split"
    ? `max(100%, ${(maxChars + digits + 8) * 2}ch)`
    : `max(100%, ${maxChars + digits * 2 + 12}ch)`;
}

/** Compute next line selection (plain click or shift-extended range on the same diff side). */
export function computeNextDiffSelection(
  lineNumber: number,
  side: DiffSide,
  shiftKey: boolean,
  anchor: { lineNumber: number; side: DiffSide } | null,
): DiffLineSelection {
  if (shiftKey && anchor && anchor.side === side) {
    return {
      start: Math.min(anchor.lineNumber, lineNumber),
      end: Math.max(anchor.lineNumber, lineNumber),
      side,
      endSide: side,
    };
  }
  return { start: lineNumber, end: lineNumber, side, endSide: side };
}

/** Resolve the line range for clicking the gutter `+` comment button (reuses active selection if clicked inside it). */
export function computeDiffCommentRange(
  lineNumber: number,
  side: DiffSide,
  selection: DiffLineSelection | null,
): DiffLineSelection {
  if (selection && (selection.side ?? "additions") === side) {
    const lo = Math.min(selection.start, selection.end);
    const hi = Math.max(selection.start, selection.end);
    if (lineNumber >= lo && lineNumber <= hi) {
      return { start: lo, end: hi, side, endSide: side };
    }
  }
  return { start: lineNumber, end: lineNumber, side, endSide: side };
}

/** Build bucketed overview ruler markers from diff rows and comment annotations. */
export function buildDiffOverviewMarkers(
  rows: readonly DiffDisplayRow[],
  delAnnotations: ReadonlyMap<number, readonly DiffAnnotationEntry[]>,
  addAnnotations: ReadonlyMap<number, readonly DiffAnnotationEntry[]>,
): OverviewMarker[] {
  if (rows.length === 0) return [];
  const entries: { rowIndex: number; kind: OverviewMarkerKind }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.type === "separator") continue;
    if (r.type === "unified") {
      if (r.kind === "addition") entries.push({ rowIndex: i, kind: "addition" });
      else if (r.kind === "deletion") entries.push({ rowIndex: i, kind: "deletion" });
      if (
        (r.oldLine !== null && delAnnotations.has(r.oldLine)) ||
        (r.newLine !== null && addAnnotations.has(r.newLine))
      ) {
        entries.push({ rowIndex: i, kind: "comment" });
      }
    } else {
      const leftDel = r.left?.kind === "deletion";
      const rightAdd = r.right?.kind === "addition";
      if (leftDel && rightAdd) entries.push({ rowIndex: i, kind: "modified" });
      else if (rightAdd) entries.push({ rowIndex: i, kind: "addition" });
      else if (leftDel) entries.push({ rowIndex: i, kind: "deletion" });
      if ((r.left && delAnnotations.has(r.left.lineNumber)) || (r.right && addAnnotations.has(r.right.lineNumber))) {
        entries.push({ rowIndex: i, kind: "comment" });
      }
    }
  }
  return computeOverviewMarkers(entries, rows.length);
}

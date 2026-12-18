import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";

import type { FluidDisplayRow } from "../viewport-diff/types";
import type { FluidRuler } from "./types";

export type FluidAnnotationEntry = { key: string; annotation: DiffLineAnnotation };

export type FluidSeparatorSpan = {
  rowIndex: number;
  fromIdx: number;
  toIdx: number;
};

/** Group line annotations by 1-based line number for O(1) lookup during row rendering. */
export function indexFluidAnnotations(
  annotations: readonly DiffLineAnnotation[] | undefined,
): Map<number, FluidAnnotationEntry[]> {
  const map = new Map<number, FluidAnnotationEntry[]>();
  if (!annotations) return map;
  let seq = 0;
  for (const annotation of annotations) {
    let list = map.get(annotation.lineNumber);
    if (!list) {
      list = [];
      map.set(annotation.lineNumber, list);
    }
    list.push({ key: `${annotation.side}-${annotation.lineNumber}-${seq++}`, annotation });
  }
  return map;
}

/** Find the highest 0-based source line index mounted in `activeSlice` (or `-1` if none). */
export function collectMaxFluidLineIndex(
  rows: readonly FluidDisplayRow[],
  activeSlice: readonly { index: number }[],
): number {
  let maxLineIdx = -1;
  for (const vi of activeSlice) {
    const r = rows[vi.index];
    if (r?.type === "line" && r.lineIndex > maxLineIdx) maxLineIdx = r.lineIndex;
  }
  return maxLineIdx;
}

/** Compute next single/shift-extended line selection in a fluid diff column. */
export function computeNextFluidSelection(
  lineNumber: number,
  side: "deletions" | "additions",
  shiftKey: boolean,
  anchorLine: number | null,
): SelectedLineRange {
  if (shiftKey && anchorLine !== null) {
    return {
      start: Math.min(anchorLine, lineNumber),
      end: Math.max(anchorLine, lineNumber),
      side,
      endSide: side,
    };
  }
  return { start: lineNumber, end: lineNumber, side, endSide: side };
}

type BuildFluidRulerParams = {
  totalLines: number;
  rows: readonly FluidDisplayRow[];
  lineToRow: Int32Array | readonly number[];
  separators: readonly FluidSeparatorSpan[];
  lineHeight: number;
  padTop: number;
  separatorHeight: number;
  fixedTops: Float64Array | null;
  domStarts: Float64Array | null;
  domSizes: Float64Array | null;
  virtualCache: readonly { start: number; size: number }[] | null;
};

/**
 * Construct an exact pixel `FluidRuler` mapping fractional 0-based source line indices
 * to Y pixel coordinates inside a FluidDiff column, supporting:
 * 1. Deterministic prefix sums (`fixedTops`) for unwrapped, unannotated columns,
 * 2. Cached DOM geometry (`domStarts` / `domSizes`) for direct wrapped/annotated columns, and
 * 3. Virtualizer measurement caches (`virtualCache`) for large (>2,000-row) dynamic columns.
 */
export function buildFluidRuler({
  totalLines,
  rows,
  lineToRow,
  separators,
  lineHeight,
  padTop,
  separatorHeight,
  fixedTops,
  domStarts,
  domSizes,
  virtualCache,
}: BuildFluidRulerParams): FluidRuler | null {
  if (totalLines === 0) {
    return { lines: 0, lineTop: () => 0, lineTops: (ps) => new Float64Array(ps.length) };
  }
  if (!fixedTops && !domStarts && rows.length > 0 && (!virtualCache || virtualCache.length === 0)) {
    return null;
  }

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

  const rowStart = (r: number) =>
    domStarts
      ? (domStarts[r] ?? padTop + r * lineHeight)
      : (fixedTops ? (fixedTops[r] ?? r * lineHeight) : (virtualCache?.[r]?.start ?? r * lineHeight)) + padTop;

  const rowSize = (r: number) =>
    domSizes
      ? (domSizes[r] ?? lineHeight)
      : fixedTops
        ? (fixedTops[r + 1] ?? (r + 1) * lineHeight) - (fixedTops[r] ?? r * lineHeight)
        : (virtualCache?.[r]?.size ?? (rows[r]?.type === "separator" ? separatorHeight : lineHeight));

  const endOfFile = rows.length > 0 ? rowStart(rows.length - 1) + rowSize(rows.length - 1) : padTop;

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
    return padTop + idx * lineHeight;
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
}

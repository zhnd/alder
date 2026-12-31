import type { DiffLineAnnotation, FileDiffMetadata } from "@pierre/diffs";

import type { SpanRange } from "@/lib/syntax";

import {
  computeOverviewMarkers,
  type FindOptions,
  findInLines,
  type OverviewMarker,
  type OverviewMarkerKind,
} from "../find-bar/libs";
import type { DiffDisplayRow, DiffLineSelection, DiffSide } from "./types";

export {
  applyHunkExpansion,
  buildDiffRows,
  buildFluidColumnRows,
  EXPANSION_STEP,
  type FluidBlockKind,
  type FluidColumnModel,
  findRowForLine,
  joinDiffLines,
} from "./rows-libs";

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

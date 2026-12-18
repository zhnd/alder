import { computeOverviewMarkers, type OverviewMarker, type OverviewMarkerKind } from "../find-bar/libs";
import type { GutterDiffKind, LineSelection } from "./types";

/** Exact CSS width for the line-number gutter, shared by `ViewportCode` and `EditableCodeView` so entering edit mode never shifts horizontally. */
export function computeGutterWidth(digits: number, enableGutterUtility: boolean): string {
  // pl-2 (8px) + optional comment button (16px + 4px margin) + digits + pr-3 (12px)
  return `calc(${digits}ch + ${enableGutterUtility ? "40px" : "20px"})`;
}

/** Compute gutter digit width and stable horizontal `minWidth` for `ViewportCode`. */
export function computeCodeMetrics(
  lineCount: number,
  maxLineLength: number,
  wrap: boolean,
): { digits: number; contentMinWidth: string } {
  const digits = Math.max(3, String(Math.max(1, lineCount)).length);
  const contentMinWidth = wrap ? "100%" : `max(100%, ${maxLineLength + digits + 10}ch)`;
  return { digits, contentMinWidth };
}

/** Compute next single or Shift-extended line selection in `ViewportCode`. */
export function computeNextCodeSelection(
  lineNumber: number,
  shiftKey: boolean,
  anchorLine: number | null,
): LineSelection {
  if (shiftKey && anchorLine !== null) {
    return { start: Math.min(anchorLine, lineNumber), end: Math.max(anchorLine, lineNumber) };
  }
  return { start: lineNumber, end: lineNumber };
}

/** Resolve the line range for clicking the gutter `+` comment button (reuses active selection if clicked inside it). */
export function computeCodeCommentRange(lineNumber: number, selection: LineSelection | null): LineSelection {
  if (selection) {
    const lo = Math.min(selection.start, selection.end);
    const hi = Math.max(selection.start, selection.end);
    if (lineNumber >= lo && lineNumber <= hi) {
      return { start: lo, end: hi };
    }
  }
  return { start: lineNumber, end: lineNumber };
}

/** Build bucketed overview ruler markers from source-view git gutter changes and comment lines. */
export function buildCodeOverviewMarkers(
  gutterDiff: ReadonlyMap<number, GutterDiffKind> | undefined,
  annotatedLines: ReadonlySet<number> | undefined,
  lineCount: number,
): OverviewMarker[] {
  if (lineCount <= 0) return [];
  const entries: { rowIndex: number; kind: OverviewMarkerKind }[] = [];
  if (gutterDiff) {
    for (const [line, kind] of gutterDiff) {
      entries.push({
        rowIndex: line - 1,
        kind: kind === "add" ? "addition" : kind === "mod" ? "modified" : "deletion",
      });
    }
  }
  if (annotatedLines) {
    for (const line of annotatedLines) {
      entries.push({ rowIndex: line - 1, kind: "comment" });
    }
  }
  return computeOverviewMarkers(entries, lineCount);
}

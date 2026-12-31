import { computeInlineDiff, type SpanRange, type ViewportTokenizer } from "@/lib/syntax";

import type { DiffAnnotationEntry, DiffFindMatch } from "./libs";
import type { DiffDisplayRow, DiffLineSelection, DiffSide } from "./types";

const EMPTY_ANNOTATIONS: readonly DiffAnnotationEntry[] = Object.freeze([]);
const EMPTY_RUNS: readonly number[] = Object.freeze([]);

export type ActiveSliceItem = { key: number | string | bigint; index: number; start: number };

type BuildVisibleRowsArgs = {
  activeSlice: readonly ActiveSliceItem[];
  rows: readonly DiffDisplayRow[];
  oldTokenizer: ViewportTokenizer;
  newTokenizer: ViewportTokenizer;
  lineDiffType: "word" | "char" | "none";
  inlineDiffCache: Map<string, ReturnType<typeof computeInlineDiff>>;
  selection: DiffLineSelection | null;
  findByRowSide?: ReadonlyMap<string, SpanRange[]>;
  activeMatch: DiffFindMatch | null;
  delAnnotations: ReadonlyMap<number, readonly DiffAnnotationEntry[]>;
  addAnnotations: ReadonlyMap<number, readonly DiffAnnotationEntry[]>;
};

/**
 * Assemble per-row view models for the mounted diff slice, caching paired
 * inline diffs so memoized `UnifiedDiffRow` and `SplitDiffRow` skip unchanged rows.
 */
export function buildVisibleDiffRows({
  activeSlice,
  rows,
  oldTokenizer,
  newTokenizer,
  lineDiffType,
  inlineDiffCache,
  selection,
  findByRowSide,
  activeMatch,
  delAnnotations,
  addAnnotations,
}: BuildVisibleRowsArgs) {
  const selSide = selection?.side ?? "additions";
  const selLo = selection ? Math.min(selection.start, selection.end) : -1;
  const selHi = selection ? Math.max(selection.start, selection.end) : -1;
  const isSelected = (lineNumber: number | null, side: DiffSide) =>
    selection !== null && lineNumber !== null && selSide === side && lineNumber >= selLo && lineNumber <= selHi;

  const getInlineDiff = (oldIdx: number, newIdx: number, oldText: string, newText: string) => {
    const key = `${oldIdx}:${newIdx}`;
    let hit = inlineDiffCache.get(key);
    if (!hit) {
      hit = computeInlineDiff(oldText, newText, lineDiffType);
      inlineDiffCache.set(key, hit);
    }
    return hit;
  };

  return activeSlice.map((vi) => {
    const row = rows[vi.index];
    if (row.type === "separator") {
      return { type: "separator" as const, key: vi.key, index: vi.index, start: vi.start, row };
    }

    if (row.type === "unified") {
      const isDel = row.kind === "deletion";
      const text = isDel ? oldTokenizer.getLine(row.oldIdx ?? -1) : newTokenizer.getLine(row.newIdx ?? -1);
      const runs = isDel ? oldTokenizer.getLineRuns(row.oldIdx ?? -1) : newTokenizer.getLineRuns(row.newIdx ?? -1);

      let diffMarks: SpanRange[] | undefined;
      if (row.pairIdx !== null && lineDiffType !== "none") {
        if (isDel) {
          const newText = newTokenizer.getLine(row.pairIdx);
          diffMarks = getInlineDiff(row.oldIdx ?? -1, row.pairIdx, text, newText).oldRanges;
        } else {
          const oldText = oldTokenizer.getLine(row.pairIdx);
          diffMarks = getInlineDiff(row.pairIdx, row.newIdx ?? -1, oldText, text).newRanges;
        }
      }

      const side: DiffSide = isDel ? "deletions" : "additions";
      const searchMarks = findByRowSide?.get(`${vi.index}:${side}`);
      const currentSearch =
        activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === side
          ? ([activeMatch.start, activeMatch.end] as const)
          : null;

      const oldAnns = row.oldLine !== null ? delAnnotations.get(row.oldLine) : undefined;
      const newAnns = row.newLine !== null ? addAnnotations.get(row.newLine) : undefined;
      const rowAnnotations = oldAnns && newAnns ? [...oldAnns, ...newAnns] : (oldAnns ?? newAnns ?? EMPTY_ANNOTATIONS);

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

    const leftText = row.left ? oldTokenizer.getLine(row.left.lineIndex) : "";
    const rightText = row.right ? newTokenizer.getLine(row.right.lineIndex) : "";

    const leftRuns = row.left ? oldTokenizer.getLineRuns(row.left.lineIndex) : EMPTY_RUNS;
    const rightRuns = row.right ? newTokenizer.getLineRuns(row.right.lineIndex) : EMPTY_RUNS;

    let leftDiffMarks: SpanRange[] | undefined;
    let rightDiffMarks: SpanRange[] | undefined;
    if (row.paired && row.left && row.right && lineDiffType !== "none") {
      const inline = getInlineDiff(row.left.lineIndex, row.right.lineIndex, leftText, rightText);
      leftDiffMarks = inline.oldRanges;
      rightDiffMarks = inline.newRanges;
    }

    const leftSearchMarks = row.left ? findByRowSide?.get(`${vi.index}:deletions`) : undefined;
    const rightSearchMarks = row.right ? findByRowSide?.get(`${vi.index}:additions`) : undefined;
    const leftCurrentSearch =
      activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === "deletions"
        ? ([activeMatch.start, activeMatch.end] as const)
        : null;
    const rightCurrentSearch =
      activeMatch && activeMatch.rowIndex === vi.index && activeMatch.side === "additions"
        ? ([activeMatch.start, activeMatch.end] as const)
        : null;

    const leftAnnotations = row.left
      ? (delAnnotations.get(row.left.lineNumber) ?? EMPTY_ANNOTATIONS)
      : EMPTY_ANNOTATIONS;
    const rightAnnotations = row.right
      ? (addAnnotations.get(row.right.lineNumber) ?? EMPTY_ANNOTATIONS)
      : EMPTY_ANNOTATIONS;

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
}

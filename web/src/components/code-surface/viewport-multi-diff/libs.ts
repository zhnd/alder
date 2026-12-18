import type { FileDiffMetadata } from "@pierre/diffs";

import type { SpanRange } from "@/lib/syntax";

import { type FindOptions, findInLines } from "../find-bar/libs";
import { buildDiffRows } from "../viewport-diff/libs";
import type { DiffDisplayRow, DiffSide, HunkExpansion } from "../viewport-diff/types";

export type MultiRow =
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

export type MultiFindMatch = {
  rowIndex: number;
  side: DiffSide;
  start: number;
  end: number;
};

export type StickyFileInfo = {
  name: string;
  prevName?: string;
  add: number;
  del: number;
  collapsed: boolean;
};

/** Total added and deleted line counts across a file's diff hunks. */
export function fileStats(diff: FileDiffMetadata): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const h of diff.hunks) {
    add += h.additionLines;
    del += h.deletionLines;
  }
  return { add, del };
}

/** Flatten optional commit header, per-file headers, and expanded diff rows into one list. */
export function buildMultiRows({
  hasHeader,
  files,
  collapsedMap,
  defaultCollapsed,
  diffStyle,
  expandedMap,
  canHydrate,
}: {
  hasHeader: boolean;
  files: readonly FileDiffMetadata[];
  collapsedMap: Record<string, boolean>;
  defaultCollapsed: boolean;
  diffStyle: "split" | "unified";
  expandedMap: Record<string, Record<number, HunkExpansion>>;
  canHydrate: boolean;
}): { rows: MultiRow[]; fileHeaderRow: Map<string, number> } {
  const rows: MultiRow[] = [];
  const fileHeaderRow = new Map<string, number>();
  if (hasHeader) rows.push({ type: "header", key: "commit-header" });
  for (let fi = 0; fi < files.length; fi++) {
    const diff = files[fi];
    const collapsed = collapsedMap[diff.name] ?? defaultCollapsed;
    const { add, del } = fileStats(diff);
    fileHeaderRow.set(diff.name, rows.length);
    rows.push({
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
      const diffRows = buildDiffRows(diff, diffStyle, expandedMap[diff.name] ?? {}, canHydrate);
      for (const r of diffRows) {
        rows.push({ type: "diff", key: `f${fi}-${r.key}`, fileIndex: fi, row: r });
      }
    }
  }
  return { rows, fileHeaderRow };
}

function stripEol(s: string): string {
  return s.endsWith("\r\n") ? s.slice(0, -2) : s.endsWith("\n") || s.endsWith("\r") ? s.slice(0, -1) : s;
}

/** Search across all expanded diff rows of a multi-file commit diff for ⌘F. */
export function findInMultiRows(
  rows: readonly MultiRow[],
  files: readonly FileDiffMetadata[],
  options: FindOptions,
): {
  matches: MultiFindMatch[];
  byRowSide: Map<string, SpanRange[]>;
  invalidRegex: boolean;
  regexError: string | null;
  truncated: boolean;
} {
  const entries: { rowIndex: number; side: DiffSide; text: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const item = rows[i];
    if (item.type !== "diff" || item.row.type === "separator") continue;
    const diff = files[item.fileIndex];
    if (!diff) continue;
    if (item.row.type === "unified") {
      if (item.row.kind === "deletion" && item.row.oldIdx !== null) {
        entries.push({ rowIndex: i, side: "deletions", text: stripEol(diff.deletionLines[item.row.oldIdx] ?? "") });
      } else if (item.row.newIdx !== null) {
        entries.push({ rowIndex: i, side: "additions", text: stripEol(diff.additionLines[item.row.newIdx] ?? "") });
      }
    } else {
      if (item.row.left) {
        entries.push({
          rowIndex: i,
          side: "deletions",
          text: stripEol(diff.deletionLines[item.row.left.lineIndex] ?? ""),
        });
      }
      if (item.row.right) {
        entries.push({
          rowIndex: i,
          side: "additions",
          text: stripEol(diff.additionLines[item.row.right.lineIndex] ?? ""),
        });
      }
    }
  }
  const res = findInLines(
    entries.map((e) => e.text),
    options,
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
  return {
    matches,
    byRowSide,
    invalidRegex: res.invalidRegex,
    regexError: res.regexError,
    truncated: res.truncated,
  };
}

/** Identify the sticky file header bar to display when virtualized scrolling sits inside a file's diff rows. */
export function findStickyFile(
  virtualItems: readonly { index: number; end: number }[],
  rows: readonly MultiRow[],
  files: readonly FileDiffMetadata[],
  scrollOffset: number,
  collapsedMap: Record<string, boolean>,
  defaultCollapsed: boolean,
): StickyFileInfo | null {
  for (const vi of virtualItems) {
    if (vi.end <= scrollOffset) continue;
    const topItem = rows[vi.index];
    if (topItem?.type === "diff") {
      const f = files[topItem.fileIndex];
      if (f) {
        const { add, del } = fileStats(f);
        return {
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
  return null;
}

/** Collect the highest mounted old & new line indices per file for lazy tokenizer advancement. */
export function collectMaxLineByFile(
  rows: readonly MultiRow[],
  activeSlice: readonly { index: number }[],
): Map<number, { oldMax: number; newMax: number }> {
  const maxByFile = new Map<number, { oldMax: number; newMax: number }>();
  for (const vi of activeSlice) {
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
  return maxByFile;
}

/** Compute stable horizontal `minWidth` for a multi-file diff surface. */
export function computeMultiMinWidth(wrap: boolean, diffStyle: "split" | "unified", maxChars: number): string {
  if (wrap) return "100%";
  return diffStyle === "split" ? `max(100%, ${(maxChars + 12) * 2}ch)` : `max(100%, ${maxChars + 18}ch)`;
}

import type { FileDiffMetadata } from "@pierre/diffs";

import type { ChangeStop } from "./types";

export function changeStops(diff: FileDiffMetadata | undefined): ChangeStop[] {
  const out: ChangeStop[] = [];
  for (const h of diff?.hunks ?? []) {
    for (const c of h.hunkContent) {
      if (c.type !== "change") continue;
      out.push(
        c.additions > 0
          ? { line: c.additionLineIndex + 1, side: "additions" }
          : { line: c.deletionLineIndex + 1, side: "deletions" },
      );
    }
  }
  return out;
}

/** Split text preserving each line's trailing newline (matches `diffFiles` and `linediff`). */
function splitKeepNewlines(text: string): string[] {
  return text === "" ? [] : text.split(/(?<=\n)/);
}

/**
 * Revert a single change block `[oldStart, oldEnd, newStart, newEnd]` (0-based
 * half-open line indices from `LineChanges`) in `newText` back to its lines in
 * `oldText`, leaving all other blocks untouched.
 */
export function revertBlock(
  oldText: string,
  newText: string,
  block: readonly [number, number, number, number],
): string {
  const [o0, o1, n0, n1] = block;
  const oldLines = splitKeepNewlines(oldText);
  const newLines = splitKeepNewlines(newText);
  return [...newLines.slice(0, n0), ...oldLines.slice(o0, o1), ...newLines.slice(n1)].join("");
}

/** Extract the raw text of lines `[start, end)` (0-based half-open) from `text`. */
export function extractBlockSide(text: string, start: number, end: number): string {
  if (end <= start) return "";
  return splitKeepNewlines(text).slice(start, end).join("");
}

/** Format a single change block as a standalone unified diff patch snippet with optional context. */
export function formatBlockPatch(
  path: string,
  oldPath: string | null | undefined,
  oldText: string,
  newText: string,
  block: readonly [number, number, number, number],
  context = 3,
): string {
  const [o0, o1, n0, n1] = block;
  const oldLines = splitKeepNewlines(oldText);
  const newLines = splitKeepNewlines(newText);
  const stripEol = (s: string) => (s.endsWith("\r\n") ? s.slice(0, -2) : s.endsWith("\n") ? s.slice(0, -1) : s);

  const pre = Math.min(context, o0, n0);
  const post = Math.min(context, oldLines.length - o1, newLines.length - n1);
  const oldStart = o0 - pre;
  const oldCount = o1 - o0 + pre + post;
  const newStart = n0 - pre;
  const newCount = n1 - n0 + pre + post;

  const lines: string[] = [
    `--- a/${oldPath ?? path}`,
    `+++ b/${path}`,
    `@@ -${oldCount === 0 ? oldStart : oldStart + 1},${oldCount} +${newCount === 0 ? newStart : newStart + 1},${newCount} @@`,
  ];
  for (let i = oldStart; i < o0; i++) lines.push(` ${stripEol(oldLines[i])}`);
  for (let i = o0; i < o1; i++) lines.push(`-${stripEol(oldLines[i])}`);
  for (let i = n0; i < n1; i++) lines.push(`+${stripEol(newLines[i])}`);
  for (let i = n1; i < n1 + post; i++) lines.push(` ${stripEol(newLines[i])}`);
  return `${lines.join("\n")}\n`;
}

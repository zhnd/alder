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

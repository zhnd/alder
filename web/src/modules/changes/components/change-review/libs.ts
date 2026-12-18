import { foldReason, partOf } from "../../libs";
import type { ChangeEntry } from "../../types";

/** Whether a key press goes to a text box (comment, find panel, or shadow-root editable diff), not review shortcuts. */
export function isTyping(e: KeyboardEvent) {
  const target = e.composedPath()[0] ?? e.target;
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

export type PrefetchTarget = {
  entry: ChangeEntry;
  part: "staged" | "unstaged" | null;
};

/**
 * Pick up to 2 adjacent changed-file entries (next, then prev) worth idle-prefetching
 * into TanStack Query cache, skipping folded generated/lock files and stale working-tree
 * entries whose "since-review" diff is fetched separately with `gcTime: 0`.
 */
export function pickPrefetchNeighbors({
  files,
  index,
  unfolded,
  staleList,
}: {
  files: readonly ChangeEntry[];
  index: number;
  unfolded: readonly string[];
  staleList: readonly string[];
}): PrefetchTarget[] {
  const count = files.length;
  if (count <= 1 || index < 0 || index >= count) return [];

  const neighborIndices = [(index + 1) % count];
  if (count > 2) neighborIndices.push((index - 1 + count) % count);

  const out: PrefetchTarget[] = [];
  for (const ni of neighborIndices) {
    const entry = files[ni];
    if (!entry) continue;
    const c = entry.change;
    if (!unfolded.includes(c.path) && foldReason(c.path, c.generated)) continue;
    const targetPart = partOf(c, entry.group);
    if (staleList.includes(c.path) && targetPart !== "staged") continue;
    out.push({ entry, part: targetPart });
  }
  return out;
}

import type { GraphRow } from "../../graph";

/** Order two selected commits older → newer (`base` → `target`) based on newest-first graph row positions. */
export function resolveComparePair(
  rows: readonly GraphRow[],
  first: string | null,
  second: string | null,
): { base: string; target: string } | null {
  if (!first || !second || first === second) return null;
  const aIdx = rows.findIndex((r) => r.commit.sha === first);
  const bIdx = rows.findIndex((r) => r.commit.sha === second);
  if (aIdx < 0 || bIdx < 0) return null;
  return aIdx > bIdx ? { base: first, target: second } : { base: second, target: first };
}

/** Row index of the selected commit's first parent in the loaded graph rows, or `-1`. */
export function findParentCommitIndex(rows: readonly GraphRow[], selectedIndex: number): number {
  const parentSha = rows[selectedIndex]?.commit.parents[0];
  return parentSha ? rows.findIndex((r) => r.commit.sha === parentSha) : -1;
}

/** Row index of the nearest child commit whose `parents` include `sha` above `selectedIndex`, or `-1`. */
export function findChildCommitIndex(rows: readonly GraphRow[], sha: string, selectedIndex: number): number {
  for (let i = selectedIndex - 1; i >= 0; i--) {
    if (rows[i].commit.parents.includes(sha)) return i;
  }
  return -1;
}

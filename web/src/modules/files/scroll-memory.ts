/**
 * Bounded in-memory LRU cache of per-file scroll positions so switching tabs
 * or returning via Back restores where the reader left off instead of snapping
 * back to line 1.
 */
const MAX_ENTRIES = 200;

export type ScrollPos = { scrollTop: number; scrollLeft: number };

const positions = new Map<string, ScrollPos>();

export function scrollKey(worktree: string, mode: "code" | "diff", path: string): string {
  return `${worktree}\0${mode}\0${path}`;
}

export function saveScrollPos(key: string, pos: ScrollPos): void {
  if (!key) return;
  if (positions.has(key)) positions.delete(key);
  positions.set(key, pos);
  if (positions.size > MAX_ENTRIES) {
    const oldest = positions.keys().next().value;
    if (oldest !== undefined) positions.delete(oldest);
  }
}

export function readScrollPos(key: string): ScrollPos | null {
  const pos = positions.get(key);
  if (!pos) return null;
  // Refresh recency
  positions.delete(key);
  positions.set(key, pos);
  return pos;
}

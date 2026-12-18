import type { Worktree } from "@/api";

/**
 * Where a worktree lives, as short as stays unambiguous: inside the main
 * worktree as `./…` (the usual `.worktrees/<branch>` layout), anywhere else
 * as its full path.
 */
export function worktreeLocation(w: Worktree, mainPath: string | null): string {
  if (!mainPath || w.path === mainPath) return w.path;
  return w.path.startsWith(`${mainPath}/`) ? `./${w.path.slice(mainPath.length + 1)}` : w.path;
}

/**
 * Prioritize worktrees with active background edits, stale reviews, or pending
 * review comments while preserving original order among ties.
 */
export function sortWorktreesByAttention(
  list: readonly Worktree[],
  attention: (path: string) => { editing: boolean; stale: number; comments: number },
): Worktree[] {
  const score = (path: string) => {
    const a = attention(path);
    return (a.editing ? 4 : 0) + (a.stale > 0 ? 2 : 0) + (a.comments > 0 ? 1 : 0);
  };
  return list
    .map((w, i) => ({ w, i, s: score(w.path) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.w);
}

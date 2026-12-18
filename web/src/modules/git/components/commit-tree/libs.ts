import type { DirEntry } from "@/api";

export type FlatTreeRow =
  | { kind: "entry"; key: string; entry: DirEntry; depth: number; open: boolean; status?: string }
  | { kind: "loading"; key: string; depth: number }
  | { kind: "error"; key: string; depth: number; message: string };

/**
 * Flatten a lazily loaded directory tree (`root` + `loaded` dir children map)
 * into visible virtual-list rows based on the currently `expanded` directories.
 */
export function flattenCommitTree(
  root: readonly DirEntry[],
  expanded: ReadonlySet<string>,
  loaded: ReadonlyMap<string, { entries?: readonly DirEntry[]; error?: string }>,
  changedStatus: ReadonlyMap<string, string>,
): FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];
  const visit = (entries: readonly DirEntry[], depth: number) => {
    for (const entry of entries) {
      const isDir = entry.kind === "dir";
      const open = isDir && expanded.has(entry.path);
      rows.push({
        kind: "entry",
        key: entry.path,
        entry,
        depth,
        open,
        status: changedStatus.get(entry.path),
      });
      if (!open) continue;
      const childState = loaded.get(entry.path);
      if (childState?.error) {
        rows.push({ kind: "error", key: `${entry.path}\0err`, depth: depth + 1, message: childState.error });
      } else if (!childState?.entries) {
        rows.push({ kind: "loading", key: `${entry.path}\0load`, depth: depth + 1 });
      } else {
        visit(childState.entries, depth + 1);
      }
    }
  };
  visit(root, 0);
  return rows;
}

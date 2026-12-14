import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "@/api";
import { sharedStorage } from "@/lib/state/storage";
import { type ByWorktree, patchWorktree } from "@/lib/state/worktrees";

type ReviewedState = {
  paths: string[];
  /** Files that were reviewed and then changed again: to review again, with what changed since (the app keeps the file as reviewed, `api.saveSnapshot`). */
  stale?: string[];
};

const INITIAL: ReviewedState = { paths: [], stale: [] };

type ReviewedStore = {
  byWorktree: ByWorktree<ReviewedState>;
  /** Mark a file reviewed or not, by hand; either way it no longer waits for a second look. */
  mark: (worktree: string, path: string, reviewed: boolean) => void;
  /** Mark multiple files reviewed or not in one store write (e.g. a whole folder or group). */
  markMany: (worktree: string, paths: string[], reviewed: boolean) => void;
  /** The agent wrote to these files: their reviewed marks turn into "changed since reviewed". */
  stalePaths: (worktree: string, paths: string[]) => void;
  /** The change stream may have missed changes: every reviewed file may have changed. */
  staleAll: (worktree: string) => void;
  /** Forget every mark of a worktree (the "reset" button). Pass `drop = false` when scheduling an undoable clear. */
  clear: (worktree: string, drop?: boolean) => void;
  /** Restore previously cleared marks (the "undo" action after reset). */
  restore: (worktree: string, paths: string[], stale: string[]) => void;
};

const without = (list: string[] | undefined, drop: Set<string>) => (list ?? []).filter((p) => !drop.has(p));

/**
 * Per-worktree "reviewed" checkmarks for the Changes view, saved by the app
 * and shared by every window (persist writes the whole record, so a window
 * holding an old copy would drop the marks another window made). When the
 * live change stream reports a reviewed file changed again, its mark moves to
 * `stale` ("changed since you reviewed it", as GitHub does) instead of
 * vanishing; when the stream may have missed changes, every mark does
 * (`modules/workbench/events.ts`).
 */
const shared = sharedStorage("changes-reviewed");

export const useReviewedStore = create<ReviewedStore>()(
  persist(
    (set, get) => {
      const update = (worktree: string, patch: (s: ReviewedState) => Partial<ReviewedState> | null) => {
        const current = get().byWorktree[worktree] ?? INITIAL;
        const delta = patch(current);
        if (!delta) return;
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, () => delta);
        if (byWorktree) set({ byWorktree });
      };
      return {
        byWorktree: {},
        mark: (worktree, path, reviewed) =>
          update(worktree, (s) => {
            const has = s.paths.includes(path);
            const stale = s.stale?.includes(path) ?? false;
            if (has === reviewed && !stale) return null;
            const one = new Set([path]);
            return {
              paths: reviewed ? [...without(s.paths, one), path] : without(s.paths, one),
              stale: without(s.stale, one),
            };
          }),
        markMany: (worktree, paths, reviewed) => {
          if (paths.length === 0) return;
          const unique = [...new Set(paths)];
          const set = new Set(unique);
          update(worktree, (s) => {
            const nextPaths = reviewed ? [...without(s.paths, set), ...unique] : without(s.paths, set);
            const nextStale = without(s.stale, set);
            if (nextPaths.length === s.paths.length && nextStale.length === (s.stale?.length ?? 0)) {
              const same = nextPaths.every((p, i) => p === s.paths[i]);
              if (same) return null;
            }
            return { paths: nextPaths, stale: nextStale };
          });
        },
        stalePaths: (worktree, paths) => {
          if (paths.length === 0) return;
          const touched = new Set(paths);
          update(worktree, (s) => {
            const hit = s.paths.filter((p) => touched.has(p));
            if (hit.length === 0) return null;
            return { paths: without(s.paths, touched), stale: [...without(s.stale, touched), ...hit] };
          });
        },
        staleAll: (worktree) =>
          update(worktree, (s) =>
            s.paths.length > 0 ? { paths: [], stale: [...without(s.stale, new Set(s.paths)), ...s.paths] } : null,
          ),
        clear: (worktree, drop = true) => {
          update(worktree, (s) => (s.paths.length > 0 || (s.stale?.length ?? 0) > 0 ? { paths: [], stale: [] } : null));
          if (drop) void api.dropSnapshots(worktree);
        },
        restore: (worktree, paths, stale) =>
          update(worktree, (s) => {
            const mergedPaths = [...new Set([...s.paths, ...paths])];
            const mergedStale = [...new Set([...(s.stale ?? []), ...stale])].filter((p) => !mergedPaths.includes(p));
            return { paths: mergedPaths, stale: mergedStale };
          }),
      };
    },
    { name: "changes-reviewed", version: 1, storage: shared.storage },
  ),
);

shared.listen(useReviewedStore);

const EMPTY: string[] = [];

/** Reviewed file paths of a worktree. */
export function useReviewedPaths(worktree: string | null): string[] {
  return useReviewedStore((s) => (worktree && s.byWorktree[worktree]?.paths) || EMPTY);
}

/** Files of a worktree reviewed once and changed since. */
export function useStalePaths(worktree: string | null): string[] {
  return useReviewedStore((s) => (worktree && s.byWorktree[worktree]?.stale) || EMPTY);
}

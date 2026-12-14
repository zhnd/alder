import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { api, type Change, keys } from "@/api";

import { useReviewedStore } from "./reviewed-store";

/**
 * Mark a changed file reviewed or not. Marking has the app keep what the file
 * reads now, so a later change by the agent can be reviewed on its own.
 */
export function useMarkReviewed(worktree: string) {
  const qc = useQueryClient();
  const mark = useReviewedStore((s) => s.mark);
  return useCallback(
    (path: string, oldPath: string | null, reviewed: boolean) => {
      mark(worktree, path, reviewed);
      if (!reviewed) {
        void api.dropSnapshot(worktree, path);
        return;
      }
      // the diff the review just showed is cached; fetchQuery loads it only when it is missing or outdated
      qc.fetchQuery({
        queryKey: keys.diff(worktree, path),
        queryFn: () => api.diff(worktree, path, oldPath),
      })
        .then((d) =>
          !d.new
            ? api.saveSnapshot(worktree, path, null)
            : d.new.kind === "text"
              ? api.saveSnapshot(worktree, path, d.new.content)
              : api.dropSnapshot(worktree, path),
        )
        .catch(() => api.dropSnapshot(worktree, path));
    },
    [qc, mark, worktree],
  );
}

/**
 * Mark many changed files reviewed or not in one store write (folder or group
 * batch action), saving or dropping their review snapshots in the background.
 */
export function useMarkReviewedMany(worktree: string) {
  const qc = useQueryClient();
  const markMany = useReviewedStore((s) => s.markMany);
  return useCallback(
    (changes: Change[], reviewed: boolean) => {
      if (changes.length === 0) return;
      markMany(
        worktree,
        changes.map((c) => c.path),
        reviewed,
      );
      if (!reviewed) {
        for (const c of changes) void api.dropSnapshot(worktree, c.path);
        return;
      }
      // Cap eager snapshot fetches for huge bulk marks so a 500-file folder never floods IPC
      const batch = changes.slice(0, 60);
      for (const c of batch) {
        qc.fetchQuery({
          queryKey: keys.diff(worktree, c.path),
          queryFn: () => api.diff(worktree, c.path, c.old_path),
        })
          .then((d) =>
            !d.new
              ? api.saveSnapshot(worktree, c.path, null)
              : d.new.kind === "text"
                ? api.saveSnapshot(worktree, c.path, d.new.content)
                : api.dropSnapshot(worktree, c.path),
          )
          .catch(() => api.dropSnapshot(worktree, c.path));
      }
    },
    [qc, markMany, worktree],
  );
}

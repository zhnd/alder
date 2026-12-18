import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { api, type FileHistoryEntry, keys } from "@/api";

export type LineRange = { start: number; end: number };

/**
 * Shared TanStack Query hook for a file's commit timeline (`git_file_history`
 * with `--follow`, or `git_line_history` when a line range is active).
 * Shared across `FileHistory`, `CommitFileDiff`, and `/git`'s inline history view
 * so switching commits never duplicates git IPC calls.
 */
export function useFileHistoryEntries(worktree: string, path: string, range: LineRange | null, enabled = true) {
  const fileQ = useInfiniteQuery({
    queryKey: keys.fileHistory(worktree, path),
    queryFn: ({ pageParam }) => api.fileHistory(worktree, path, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.more ? all.reduce((n, p) => n + p.entries.length, 0) : undefined),
    enabled: enabled && !!path && !range,
  });
  const lineQ = useQuery({
    queryKey: keys.lineHistory(worktree, path, range?.start ?? 0, range?.end ?? 0),
    queryFn: () => api.lineHistory(worktree, path, range!.start, range!.end),
    enabled: enabled && !!path && !!range,
  });

  const entries: FileHistoryEntry[] = range
    ? (lineQ.data ?? []).map((c) => ({ ...c, path, status: "M" }))
    : (fileQ.data?.pages.flatMap((p) => p.entries) ?? []);
  const loaded = range ? !!lineQ.data : !!fileQ.data;
  const error = range ? lineQ.error : fileQ.error;
  const onEndReached = () => {
    if (enabled && !range && fileQ.hasNextPage && !fileQ.isFetchingNextPage) {
      void fileQ.fetchNextPage();
    }
  };
  const loadingMore = !range && fileQ.isFetchingNextPage;

  return { entries, loaded, error, onEndReached, loadingMore };
}

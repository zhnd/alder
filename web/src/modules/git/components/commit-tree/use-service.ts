import { useQueries, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useMemo, useRef, useState } from "react";

import { api, keys } from "@/api";

import { flattenCommitTree } from "./libs";
import type { Props } from "./types";

const ROW_HEIGHT = 28;

export function useService({ worktree, sha, changedFiles }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const expandedList = useMemo(() => [...expanded], [expanded]);

  const root = useQuery({
    queryKey: keys.treeEntries(worktree, sha, ""),
    queryFn: () => api.treeEntries(worktree, sha, ""),
    staleTime: Infinity,
  });

  const dirQueries = useQueries({
    queries: expandedList.map((dir) => ({
      queryKey: keys.treeEntries(worktree, sha, dir),
      queryFn: () => api.treeEntries(worktree, sha, dir),
      staleTime: Infinity,
    })),
  });

  const changedStatus = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of changedFiles) m.set(f.path, f.status);
    return m;
  }, [changedFiles]);

  const loaded = useMemo(() => {
    const m = new Map<string, { entries?: (typeof root)["data"]; error?: string }>();
    for (let i = 0; i < expandedList.length; i++) {
      const q = dirQueries[i];
      if (!q) continue;
      m.set(expandedList[i], { entries: q.data, error: q.error?.message });
    }
    return m;
  }, [expandedList, dirQueries]);

  const rows = useMemo(
    () => (root.data ? flattenCommitTree(root.data, expanded, loaded, changedStatus) : []),
    [root.data, expanded, loaded, changedStatus],
  );

  const toggleDir = useCallback((dir: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }, []);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 16,
  });

  return {
    root,
    rows,
    toggleDir,
    scroller,
    totalSize: virtual.getTotalSize(),
    visible: virtual.getVirtualItems(),
  };
}

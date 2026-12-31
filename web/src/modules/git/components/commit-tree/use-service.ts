import { useQueries, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { api, keys } from "@/api";

import { readCommitTreeSnapshot, saveCommitTreeSnapshot, useDetailReturnStore } from "../../detail-return-store";
import { flattenCommitTree } from "./libs";
import type { Props } from "./types";

const ROW_HEIGHT = 28;

export function useService({ worktree, sha, changedFiles, onOpenFile }: Props) {
  const initialSnap = useRef(readCommitTreeSnapshot(worktree, sha));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialSnap.current?.expanded ?? []));
  const [selectedPath, setSelectedPath] = useState<string | null>(() => initialSnap.current?.selectedPath ?? null);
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

  // Restore scrollTop once the root tree has rendered after returning from RevisionView
  const restoredRef = useRef(false);
  useLayoutEffect(() => {
    if (restoredRef.current || !root.data || !scroller.current) return;
    restoredRef.current = true;
    const savedTop = initialSnap.current?.scrollTop ?? 0;
    if (savedTop > 0) scroller.current.scrollTop = savedTop;
  }, [root.data]);

  // Persist expanded dirs, selection, and scroll offset on unmount
  const stateRef = useRef({ expanded, selectedPath });
  stateRef.current = { expanded, selectedPath };
  useEffect(() => {
    return () => {
      saveCommitTreeSnapshot(worktree, sha, {
        expanded: [...stateRef.current.expanded],
        selectedPath: stateRef.current.selectedPath,
        scrollTop: scroller.current?.scrollTop ?? 0,
      });
    };
  }, [worktree, sha]);

  const openFile = useCallback(
    (path: string) => {
      setSelectedPath(path);
      saveCommitTreeSnapshot(worktree, sha, {
        expanded: [...stateRef.current.expanded],
        selectedPath: path,
        scrollTop: scroller.current?.scrollTop ?? 0,
      });
      useDetailReturnStore.getState().setReturnTo({ worktree, sha, commitTree: true });
      onOpenFile(path);
    },
    [worktree, sha, onOpenFile],
  );

  return {
    root,
    rows,
    selectedPath,
    toggleDir,
    openFile,
    scroller,
    totalSize: virtual.getTotalSize(),
    visible: virtual.getVirtualItems(),
  };
}

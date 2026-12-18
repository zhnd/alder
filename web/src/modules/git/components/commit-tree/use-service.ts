import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { api, keys } from "@/api";

import type { Props } from "./types";

export function useService({ worktree, sha, changedFiles }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const root = useQuery({
    queryKey: keys.treeEntries(worktree, sha, ""),
    queryFn: () => api.treeEntries(worktree, sha, ""),
    staleTime: Infinity,
  });

  const changedStatus = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of changedFiles) m.set(f.path, f.status);
    return m;
  }, [changedFiles]);

  const toggleDir = (dir: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  };

  return { root, expanded, toggleDir, changedStatus };
}

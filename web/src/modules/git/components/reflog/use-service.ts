import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { api, keys } from "@/api";

import type { Props } from "./types";

export function useService({ worktree, q }: Props) {
  const r = useQuery({
    queryKey: keys.reflog(worktree),
    queryFn: () => api.reflog(worktree, 200),
  });
  const items = useMemo(() => {
    const list = r.data ?? [];
    if (!q) return list;
    const needle = q.toLowerCase();
    return list.filter(
      (e) =>
        e.action.toLowerCase().includes(needle) ||
        e.selector.toLowerCase().includes(needle) ||
        e.sha.toLowerCase().startsWith(needle),
    );
  }, [r.data, q]);
  return { r, items };
}

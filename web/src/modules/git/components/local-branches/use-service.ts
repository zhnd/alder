import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, keys } from "@/api";

import { LOCAL_PAGE } from "./constants";
import type { Props } from "./types";

export function useService({ worktree, q }: Props) {
  const r = useQuery({
    queryKey: keys.branches(worktree, q),
    queryFn: () => api.branches(worktree, q),
    staleTime: 30_000,
  });
  const [limit, setLimit] = useState(LOCAL_PAGE);
  const list = r.data?.items ?? [];
  const total = r.data?.total ?? 0;
  const gone = list.filter((b) => b.gone).length;
  const showMore = () => setLimit((l) => l + 100);
  return { r, limit, total, list, gone, showMore };
}

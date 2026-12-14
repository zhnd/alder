import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, keys } from "@/api";

import type { Props } from "./types";

export function useService({ worktree }: Props) {
  const [days, setDays] = useState<number | null>(90);
  const r = useQuery({
    queryKey: keys.contributors(worktree, days),
    queryFn: () => api.contributors(worktree, days),
    staleTime: 5 * 60_000,
  });
  const items = r.data?.items ?? [];
  const truncated = r.data?.truncated ?? false;
  const sampledLimit = r.data?.limit ?? 0;
  const max = items[0]?.commits ?? 1;
  const [limit, setLimit] = useState(30);
  const showMore = () => setLimit((l) => l + 100);
  return { days, setDays, r, items, truncated, sampledLimit, max, limit, showMore };
}

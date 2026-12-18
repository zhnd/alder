import { useQuery } from "@tanstack/react-query";

import { api, keys } from "@/api";

import { diffStats } from "../../libs";
import { useFileView } from "../../use-file-view";
import type { Props } from "./types";

export function useService({ worktree, base, target }: Props) {
  const q = useQuery({
    queryKey: keys.compare(worktree, base, false, target, "direct"),
    queryFn: () => api.compare(worktree, base, false, target, "direct"),
    retry: false,
  });
  const [view, setView] = useFileView();
  const { add, del } = diffStats(q.data?.files ?? []);
  return { q, view, setView, add, del };
}

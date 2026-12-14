import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { api, keys } from "@/api";

import type { Props } from "./types";

export function useService({ worktree, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const deferred = useDeferredValue(q);
  const refs = useQuery({
    queryKey: keys.refs(worktree, deferred),
    queryFn: () => api.refs(worktree, deferred),
    enabled: open,
    staleTime: 30_000,
  });
  const pick = (ref: string) => {
    onChange(ref);
    setOpen(false);
    setQ("");
  };
  const isSha = /^[0-9a-f]{7,40}$/i.test(value ?? "");
  const querySha = /^[0-9a-f]{7,40}$/i.test(q.trim()) ? q.trim() : null;
  return { open, setOpen, q, setQ, refs, pick, isSha, querySha };
}

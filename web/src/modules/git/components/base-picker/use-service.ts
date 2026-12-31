import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { api, keys } from "@/api";

import type { Props } from "./types";

/** Recognizes short/full SHAs and relative Git revision expressions (`HEAD`, `HEAD~3`, `main^2`, `@{u}`). */
function isDirectRefExpr(raw: string): boolean {
  if (/^[0-9a-f]{4,40}$/i.test(raw)) return true;
  if (/^(?:HEAD|@)(?:[~^]\d*|\{[^}]+\})*$/i.test(raw)) return true;
  return /^[a-zA-Z0-9._/-]+(?:[~^]\d+|@\{[^}]+\})+$/.test(raw);
}

export function useService({ worktree, value, suggestions, onChange }: Props) {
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
  const trimmed = q.trim();
  const isSha = /^[0-9a-f]{7,40}$/i.test(value ?? "");
  const queryRef = trimmed && isDirectRefExpr(trimmed) ? trimmed : null;
  // Deduplicate suggested refs out of the recent refs list when no search query is active
  const suggestionSet = !q ? new Set(suggestions) : null;
  const filteredRefs = (refs.data ?? []).filter((r) => !suggestionSet?.has(r.name));
  return { open, setOpen, q, setQ, refs, filteredRefs, pick, isSha, queryRef };
}

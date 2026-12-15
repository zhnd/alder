import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { api, keys } from "@/api";

import { diffStats, messageBody } from "../../libs";
import { useFileView } from "../../use-file-view";
import type { Props } from "./types";

export function useService({ worktree, sha }: Props) {
  const q = useQuery({
    queryKey: keys.commit(worktree, sha),
    queryFn: () => api.commit(worktree, sha),
  });
  const [view, setView] = useFileView();
  const [expanded, setExpanded] = useState(false);
  // another commit starts folded again
  const [shownSha, setShownSha] = useState(sha);
  if (shownSha !== sha) {
    setShownSha(sha);
    setExpanded(false);
  }
  const body = q.data ? messageBody(q.data.message) : "";
  // whether the folded body hides lines: measured, since wrapping depends on the panel's width
  const [bodyEl, setBodyEl] = useState<HTMLParagraphElement | null>(null);
  const [clamped, setClamped] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new body of the same folded height (4 lines before and after) resizes nothing, so the text itself re-measures
  useEffect(() => {
    if (!bodyEl || expanded) return;
    const measure = () => setClamped(bodyEl.scrollHeight > bodyEl.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bodyEl);
    return () => ro.disconnect();
  }, [bodyEl, expanded, body]);
  const longBody = expanded || clamped;
  const [copiedSha, setCopiedSha] = useState(false);
  const copySha = () => {
    void navigator.clipboard
      .writeText(sha)
      .then(() => {
        setCopiedSha(true);
        toast.success("已复制提交号", { description: sha.slice(0, 12) });
        window.setTimeout(() => setCopiedSha(false), 1500);
      })
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };
  const { add, del } = diffStats(q.data?.files ?? []);
  return {
    q,
    view,
    setView,
    body,
    setBodyEl,
    longBody,
    expanded,
    toggleExpanded: () => setExpanded((v) => !v),
    copiedSha,
    copySha,
    add,
    del,
  };
}

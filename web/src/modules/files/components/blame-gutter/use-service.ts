import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { api, keys } from "@/api";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { useOpenCommit } from "@/modules/git/navigation";

import { heat } from "./libs";
import type { Props } from "./types";

export function useService({ worktree, path, revision = null, scroller, onBlamePrevious, onHasIgnoreRevs }: Props) {
  const onOpen = useOpenCommit();
  const ignoreRevs = usePreferences((s) => s.blameIgnoreRevs);
  const q = useQuery({
    queryKey: keys.blame(worktree, path, revision, ignoreRevs),
    queryFn: () => api.blame(worktree, path, { revision, ignoreRevs }),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (q.data) onHasIgnoreRevs?.(q.data.has_ignore_revs);
  }, [q.data, onHasIgnoreRevs]);
  const lineHeight = useCodeLineHeight();
  // y of line 1's top inside the scroll content, the scroll offset, viewport height
  const [geo, setGeo] = useState<{ line1: number; top: number; height: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: q.data re-measures once the blame has arrived, lineHeight once the code font changed
  useEffect(() => {
    if (!scroller) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const box = scroller.getBoundingClientRect();
      let el = scroller.querySelector<HTMLElement>("[data-line]");
      if (!el) {
        for (const host of scroller.querySelectorAll("*")) {
          const found = host.shadowRoot?.querySelector<HTMLElement>("[data-line]");
          if (found) {
            el = found;
            break;
          }
        }
      }
      if (!el) return;
      const n = Number(el.getAttribute("data-line"));
      const y = el.getBoundingClientRect().top - box.top + scroller.scrollTop;
      setGeo({ line1: y - (n - 1) * lineHeight, top: scroller.scrollTop, height: scroller.clientHeight });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    schedule();
    const settle = setTimeout(schedule, 300); // first paint of highlighted rows
    scroller.addEventListener("scroll", schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(scroller);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(settle);
      scroller.removeEventListener("scroll", schedule);
      ro.disconnect();
    };
  }, [scroller, q.data, lineHeight]);

  const blocks = useMemo(() => {
    if (!q.data) return [];
    const times = Object.values(q.data.commits)
      .filter((c) => !c.uncommitted)
      .map((c) => c.time);
    const lo = Math.min(...times);
    const hi = Math.max(...times);
    return q.data.ranges.map(([start, count, sha]) => {
      const c = q.data.commits[sha];
      const t = c.uncommitted || hi === lo ? 0 : 1 - (c.time - lo) / (hi - lo);
      return { start, count, sha, c, color: c.uncommitted ? "var(--signal)" : heat(t) };
    });
  }, [q.data]);

  const blockByKey = useMemo(() => new Map(blocks.map((b) => [`${b.start}:${b.sha}`, b])), [blocks]);
  const copySha = (sha: string) => {
    void navigator.clipboard
      .writeText(sha)
      .then(() => toast.success("已复制提交号", { description: sha.slice(0, 7) }))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };

  return { onOpen, onBlamePrevious, copySha, q, geo, blocks, blockByKey, lineHeight };
}

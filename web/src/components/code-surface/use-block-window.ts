import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  BLOCK_OVERSCAN,
  BLOCK_STEP,
  buildPrefixTops,
  CHUNKED_DIRECT_THRESHOLD,
  computeAlignedScrollTop,
  computeBlockRange,
  DIRECT_CHUNK_SIZE,
  DIRECT_RENDER_THRESHOLD,
} from "./block-window-libs";

export { CHUNKED_DIRECT_THRESHOLD, DIRECT_CHUNK_SIZE, DIRECT_RENDER_THRESHOLD };

/**
 * Scroll a direct normal-flow container to the DOM element with `[data-row-index="<index>"]`.
 * Works accurately even when `wrap` is ON, inline comment annotations vary row heights, or
 * unvisited `content-visibility: auto` chunks above the target refine their height on reveal.
 */
export function scrollToDirectRow(
  scrollEl: HTMLDivElement | null,
  index: number,
  align: "start" | "center" | "auto" = "center",
): void {
  if (!scrollEl || index < 0) return;
  const apply = () => {
    const target = scrollEl.querySelector<HTMLElement>(`[data-row-index="${index}"]`);
    if (!target) return;
    const scrollerRect = scrollEl.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const itemTop = targetRect.top - scrollerRect.top + scrollEl.scrollTop;
    const nextTop = computeAlignedScrollTop(
      itemTop,
      targetRect.height,
      scrollEl.clientHeight,
      scrollEl.scrollTop,
      align,
    );
    if (nextTop !== null) scrollEl.scrollTop = nextTop;
  };
  apply();
  // One-frame settle for wrapped lines revealed across previously skipped `content-visibility: auto` chunks
  requestAnimationFrame(apply);
}

/**
 * Reset a `@tanstack/react-virtual` instance's size cache AND immediately re-measure every
 * already-mounted `[data-index]` DOM node. Without the second step, calling `virtualizer.measure()`
 * resets cached sizes back to `estimateSize` (`22px`) without re-triggering ResizeObserver on
 * already-observed rows, causing wrapped multi-line rows to overlap the rows below them.
 */
export function remeasureVirtualizer(
  virtualizer: { measure: () => void; measureElement: (el: Element | null) => void },
  scrollEl: HTMLElement | null,
): void {
  virtualizer.measure();
  if (!scrollEl) return;
  for (const el of scrollEl.querySelectorAll<HTMLElement>("[data-index]")) {
    virtualizer.measureElement(el);
  }
}

export type BlockWindowState = {
  startIndex: number;
  endIndex: number;
  totalSize: number;
  offsetY: number;
  /** Exact prefix-sum row tops when `rowHeights` was provided (used by FluidDiff's O(1) ruler). */
  tops: Float64Array | null;
  scrollToIndex: (index: number, align?: "start" | "center" | "auto") => void;
};

type FixedOptions = {
  count: number;
  rowHeight: number;
  /** Optional exact per-row heights (e.g. mixed 28px separators + 22px code rows in fixed-height diffs). */
  rowHeights?: readonly number[] | null;
  scrollEl: HTMLDivElement | null;
  /** When false (dynamic wrap/annotation mode), returns null so the caller falls back to `useVirtualizer`. */
  enabled: boolean;
  /** Identity of the displayed document; changing it resets the mounted slice to row 0 synchronously. */
  resetKey?: unknown;
  directThreshold?: number;
};

/**
 * High-speed quantized block window for fixed-height large code and diff surfaces (> 2,000/4,000 rows)
 * on WebKit/WKWebView.
 */
export function useBlockWindow({
  count,
  rowHeight,
  rowHeights = null,
  scrollEl,
  enabled,
  resetKey,
  directThreshold = DIRECT_RENDER_THRESHOLD,
}: FixedOptions): BlockWindowState | null {
  const tops = useMemo(
    () => (enabled && rowHeights ? buildPrefixTops(count, rowHeight, rowHeights) : null),
    [enabled, rowHeights, count, rowHeight],
  );

  const totalSize = tops ? (tops[count] ?? 0) : count * rowHeight;
  const direct = enabled && count <= directThreshold;

  const initialEnd = Math.min(Math.max(0, count - 1), BLOCK_OVERSCAN * 2 + BLOCK_STEP + 60);
  const [range, setRange] = useState<{ start: number; end: number }>(() => ({
    start: 0,
    end: initialEnd,
  }));
  const [keyFor, setKeyFor] = useState(resetKey);
  if (keyFor !== resetKey) {
    setKeyFor(resetKey);
    if (range.start !== 0 || range.end !== initialEnd) {
      setRange({ start: 0, end: initialEnd });
    }
  }
  const activeRange = keyFor !== resetKey ? { start: 0, end: initialEnd } : range;
  const rangeRef = useRef(activeRange);
  rangeRef.current = activeRange;

  const computeRange = useCallback(
    (el: HTMLDivElement | null) =>
      computeBlockRange(count, directThreshold, el?.scrollTop ?? 0, el?.clientHeight ?? 900, rowHeight, tops),
    [count, directThreshold, rowHeight, tops],
  );

  useEffect(() => {
    if (!enabled || direct || !scrollEl) return;

    const sync = () => {
      const next = computeRange(scrollEl);
      const cur = rangeRef.current;
      if (next.start !== cur.start || next.end !== cur.end) {
        rangeRef.current = next;
        setRange(next);
      }
    };

    sync();
    scrollEl.addEventListener("scroll", sync, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(scrollEl);
    return () => {
      scrollEl.removeEventListener("scroll", sync);
      ro?.disconnect();
    };
  }, [enabled, direct, scrollEl, computeRange]);

  const scrollToIndex = useCallback(
    (index: number, align: "start" | "center" | "auto" = "center") => {
      if (!scrollEl || count <= 0) return;
      const clamped = Math.max(0, Math.min(count - 1, index));
      const itemTop = tops ? tops[clamped] : clamped * rowHeight;
      const itemSize = tops ? tops[clamped + 1] - tops[clamped] : rowHeight;
      const nextTop = computeAlignedScrollTop(itemTop, itemSize, scrollEl.clientHeight, scrollEl.scrollTop, align);
      if (nextTop !== null) scrollEl.scrollTop = nextTop;
    },
    [scrollEl, count, rowHeight, tops],
  );

  if (!enabled) return null;

  const startIndex = direct ? 0 : Math.min(activeRange.start, Math.max(0, count - 1));
  const endIndex = direct ? count - 1 : Math.min(activeRange.end, count - 1);
  const offsetY = count > 0 && startIndex < count ? (tops ? tops[startIndex] : startIndex * rowHeight) : 0;

  return {
    startIndex,
    endIndex,
    totalSize,
    offsetY,
    tops,
    scrollToIndex,
  };
}

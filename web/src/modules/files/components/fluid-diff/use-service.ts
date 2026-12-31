import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { applyHunkExpansion, type HunkExpansion } from "@/components/code-surface/viewport-diff";
import type { ViewportFluidColumnHandle } from "@/components/code-surface/viewport-fluid-column";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";

import { useFindReferences, useGoToDefinition } from "../../definition";
import { alignedAt, alignment, diffBlocks, observeColumns, scrollsInside } from "../../fluid";
import { useFindShortcut } from "../../viewer";
import { columnTops, type Frame, pixelTable, refreshTable, type Table, topFor, topFromColumn } from "./libs";
import type { Props } from "./types";

export function useService({ worktree, path, oldName, diff, only, at, target, lineTarget, comments }: Props) {
  const lineHeight = useCodeLineHeight();
  const wrap = usePreferences((s) => s.wrap);
  const indicators = usePreferences((s) => s.diffIndicators);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const blocks = useMemo(() => diffBlocks(diff), [diff]);
  const segments = useMemo(
    () => alignment(blocks, diff.deletionLines.length, diff.additionLines.length),
    [blocks, diff],
  );

  // Shared expansion map keeps both Fluid columns unfolded in lockstep
  const [expandedHunks, setExpandedHunks] = useState<Record<number, HunkExpansion>>({});
  const [expandedFor, setExpandedFor] = useState(diff);
  if (expandedFor !== diff) {
    setExpandedFor(diff);
    setExpandedHunks({});
  }
  const onExpandHunk = useCallback((gapIndex: number, direction: "up" | "down" | "all") => {
    setExpandedHunks((prev) => applyHunkExpansion(prev, gapIndex, direction));
  }, []);

  const newAnnotations = useMemo(
    () => comments?.annotations.filter((a) => a.side === "additions"),
    [comments?.annotations],
  );
  const hasComments = !!comments;
  const handles = {
    old: useRef<ViewportFluidColumnHandle | null>(null),
    new: useRef<ViewportFluidColumnHandle | null>(null),
  };

  const onGutterUtilityClick = comments
    ? (range: SelectedLineRange) => {
        comments.onAdd(range, diff);
        requestAnimationFrame(() => handles.new.current?.setSelectedLines(null));
      }
    : undefined;

  const renderAnnotation = comments ? (annotation: DiffLineAnnotation) => comments.render(annotation, diff) : undefined;

  const onTokenClick = useCallback(
    (
      { tokenText, lineNumber, charOffset }: { tokenText: string; lineNumber: number; charOffset: number },
      ev: MouseEvent,
    ) => {
      const loc = {
        path,
        line: lineNumber,
        col: charOffset,
        token: tokenText,
        anchor: { x: ev.clientX, y: ev.clientY },
      };
      if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
        ev.preventDefault();
        void findReferences(loc);
      } else if (ev.metaKey || ev.ctrlKey) {
        ev.preventDefault();
        void goToDefinition(loc);
      }
    },
    [path, goToDefinition, findReferences],
  );

  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [left, setLeft] = useState<HTMLDivElement | null>(null);
  const [right, setRight] = useState<HTMLDivElement | null>(null);
  // ⌘F: target whichever column currently holds focus or a text selection, defaulting to the new column
  const findHandle = useRef<{ openSearch: () => void }>(null);
  findHandle.current = {
    openSearch: () => {
      if (only) {
        handles[only].current?.openSearch();
        return;
      }
      const selNode = window.getSelection()?.anchorNode ?? null;
      const inLeft = !!left && ((selNode !== null && left.contains(selNode)) || left.contains(document.activeElement));
      (inLeft ? handles.old : handles.new).current?.openSearch();
    },
  };
  useFindShortcut(findHandle, container);

  // where each column's lines are (direct O(1) virtualizer measurements)
  // biome-ignore lint/correctness/useExhaustiveDependencies: handles are refs; layout props invalidate cached rulers
  const rulers = useCallback(() => {
    if (!left || !right) return null;
    const old = handles.old.current?.getRuler();
    const neu = handles.new.current?.getRuler();
    return old && neu ? { old, new: neu } : null;
  }, [left, right, diff, lineHeight, wrap, expandedHunks]);

  // the aligned coordinate's top, in pixels: what scrolling moves
  const top = useRef(0);
  const scrollTo = useRef<(v: number) => void>(() => {});
  const lastFluidPath = useRef(path);
  // Reset scroll synchronously before paint on file switch (including single-column `only` new/deleted files)
  useLayoutEffect(() => {
    if (lastFluidPath.current === path) return;
    lastFluidPath.current = path;
    top.current = 0;
    if (only && container) {
      container.scrollTop = 0;
      container.scrollLeft = 0;
    }
  }, [path, only, container]);

  // Synchronized scrolling between the two Fluid columns
  useEffect(() => {
    if (only || !container || !left || !right) return;
    const expected = { old: -1, new: -1 };
    let table: { widths: string; heights: string; table: Table } | null = null;
    const frame = (): Frame | null => {
      const r = rulers();
      if (!r) return null;
      const widths = `${left.clientWidth}:${right.clientWidth}`;
      const heights = `${left.scrollHeight}:${right.scrollHeight}`;
      if (!table || table.widths !== widths) table = { widths, heights, table: pixelTable(segments, r) };
      else if (table.heights !== heights) {
        const near = (el: HTMLElement): [number, number] => [
          el.scrollTop - 2 * el.clientHeight,
          el.scrollTop + 3 * el.clientHeight,
        ];
        table = {
          widths,
          heights,
          table: refreshTable(table.table, segments, r, { old: near(left), new: near(right) }),
        };
      }
      const bottom = right.scrollHeight - table.table.new[table.table.new.length - 1];
      return { height: right.clientHeight, bottom, table: table.table };
    };
    const set = (el: HTMLElement, side: "old" | "new", value: number) => {
      const v = Math.round(Math.min(el.scrollHeight - el.clientHeight, Math.max(0, value)));
      expected[side] = v;
      if (Math.abs(el.scrollTop - v) >= 1) el.scrollTop = v;
    };
    let settle = 0;
    let heights = "";
    const measure = () => `${left.scrollHeight}:${right.scrollHeight}`;
    const apply = (next: number, onlySide?: "old" | "new", dir = 0) => {
      const f = frame();
      if (!f) return;
      const tops = columnTops(next, f);
      top.current = tops.top;
      const hold = (el: HTMLElement, v: number) =>
        dir > 0 ? Math.max(v, el.scrollTop) : dir < 0 ? Math.min(v, el.scrollTop) : v;
      if (onlySide !== "new") set(left, "old", hold(left, tops.old));
      if (onlySide !== "old") set(right, "new", hold(right, tops.new));
      heights = measure();
      cancelAnimationFrame(settle);
      let frames = 0;
      settle = requestAnimationFrame(function again() {
        if (measure() !== heights) {
          heights = measure();
          const g = frame();
          if (g && onlySide) {
            const lead = onlySide === "old" ? "new" : "old";
            const t = columnTops(topFromColumn(lead, (lead === "old" ? left : right).scrollTop, g), g);
            top.current = t.top;
            if (onlySide === "old") set(left, "old", t.old);
            else set(right, "new", t.new);
          } else if (g) {
            const t = columnTops(top.current, g);
            set(left, "old", t.old);
            set(right, "new", t.new);
          }
        }
        if (frames++ < 10) settle = requestAnimationFrame(again);
      });
    };
    scrollTo.current = (v) => {
      const f = frame();
      if (f) apply(topFor(v, f));
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (!frame()) return;
      release();
      const evPath = e.composedPath();
      const column = evPath.includes(left) ? left : right;
      if (scrollsInside(evPath, column, e.deltaY)) return;
      e.preventDefault();
      wheeled = performance.now();
      const unit = e.deltaMode === 1 ? lineHeight : e.deltaMode === 2 ? right.clientHeight : 1;
      apply(top.current + e.deltaY * unit, undefined, Math.sign(e.deltaY));
    };
    const pressed = { old: false, new: false };
    const typed = { old: 0, new: 0 };
    const press = (side: "old" | "new") => () => {
      pressed[side] = true;
    };
    const release = () => {
      pressed.old = false;
      pressed.new = false;
    };
    const onKey = (e: KeyboardEvent) => {
      const side = e.target instanceof Node && left.contains(e.target) ? "old" : "new";
      typed[side] = performance.now();
    };
    let replace = 0;
    const onScroll = (side: "old" | "new") => () => {
      const el = side === "old" ? left : right;
      if (Math.abs(el.scrollTop - expected[side]) < 2) return;
      if (!pressed[side] && performance.now() - typed[side] > 600) {
        cancelAnimationFrame(replace);
        replace = requestAnimationFrame(() => apply(top.current));
        return;
      }
      const f = frame();
      if (!f) return;
      const next = topFromColumn(side, el.scrollTop, f);
      expected[side] = el.scrollTop;
      apply(next, side === "old" ? "new" : "old");
    };
    const onLeft = onScroll("old");
    const onRight = onScroll("new");
    const onPressLeft = press("old");
    const onPressRight = press("new");
    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("keydown", onKey);
    left.addEventListener("pointerdown", onPressLeft);
    right.addEventListener("pointerdown", onPressRight);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    left.addEventListener("scroll", onLeft, { passive: true });
    right.addEventListener("scroll", onRight, { passive: true });
    let resized = 0;
    let wheeled = 0;
    const stopObserving = observeColumns([left, right], () => {
      cancelAnimationFrame(resized);
      resized = requestAnimationFrame(() => {
        const f = frame();
        if (!f || performance.now() - wheeled < 300) return;
        const lead = pressed.old || performance.now() - typed.old < 600 ? "old" : "new";
        const el = lead === "old" ? left : right;
        expected[lead] = el.scrollTop;
        apply(topFromColumn(lead, el.scrollTop, f), lead === "old" ? "new" : "old");
      });
    });
    let tries = 0;
    let raf = requestAnimationFrame(function first() {
      if (!frame() && tries++ < 120) raf = requestAnimationFrame(first);
      else apply(top.current);
    });
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(settle);
      cancelAnimationFrame(replace);
      cancelAnimationFrame(resized);
      stopObserving();
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("keydown", onKey);
      left.removeEventListener("pointerdown", onPressLeft);
      right.removeEventListener("pointerdown", onPressRight);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
      left.removeEventListener("scroll", onLeft);
      right.removeEventListener("scroll", onRight);
    };
  }, [only, container, left, right, rulers, segments, lineHeight]);

  // the change stepper: bring the change a third of the way down
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new request only, with the layout as it is then
  useEffect(() => {
    const b = target && blocks[target.index];
    if (!b) return;
    if (only) {
      handles[only].current?.scrollToLine(b[only].at + 1, "center");
      return;
    }
    scrollTo.current(b.old.count ? alignedAt(segments, b.old.at, "old") : alignedAt(segments, b.new.at, "new"));
  }, [target]);

  // explicit line jump (e.g. clicking a review comment in CommentsPanel)
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new request only, with the layout as it is then
  useEffect(() => {
    if (!lineTarget) return;
    if (only) {
      handles[only].current?.scrollToLine(lineTarget.line, "center");
      return;
    }
    const side = lineTarget.side === "deletions" ? "old" : "new";
    scrollTo.current(alignedAt(segments, Math.max(0, lineTarget.line - 1), side));
  }, [lineTarget]);

  return {
    handles,
    diff,
    path,
    oldName,
    blocks,
    expandedHunks,
    onExpandHunk,
    wrap,
    lineHeight,
    indicators,
    newAnnotations,
    hasComments,
    onGutterUtilityClick,
    renderAnnotation,
    onTokenClick,
    setContainer,
    left,
    right,
    setLeft,
    setRight,
    rulers,
    at,
    only,
  };
}

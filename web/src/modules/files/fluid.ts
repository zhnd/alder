import type { FileDiffMetadata } from "@pierre/diffs";

/**
 * The fluid diff layout (Kaleidoscope's "Fluid"): the old and the new file in
 * two columns that are not padded to line up, scrolled together, with curves
 * in a gutter between them joining each change's two sides.
 *
 * Positions are in lines, 0-based: line index `i` is file line `i + 1`, and a
 * position between lines is a fraction. Each column's ruler (`ViewportFluidColumn`)
 * turns them into pixels (lines wrap and fold, so rows differ in height).
 */

export type ChangeKind = "add" | "del" | "mod";

/** One change: `count` lines from line index `at` on each side (0 lines: the place it was removed from or goes to). */
export type Block = { kind: ChangeKind; old: { at: number; count: number }; new: { at: number; count: number } };

/** A stretch of the aligned coordinate and the lines it covers on each side. */
type Segment = { v0: number; v1: number; o0: number; o1: number; n0: number; n1: number };

/** Where one column's lines are: the top of line position `i` (a fraction between lines), in its scroll content. */
export type Ruler = {
  lineTop(i: number): number;
  /** `lineTop` of many positions at once, in ascending order. */
  lineTops(positions: ArrayLike<number>): Float64Array;
  lines: number;
};

/** The changes of a whole-file diff, in file order. */
export function diffBlocks(diff: FileDiffMetadata): Block[] {
  const blocks: Block[] = [];
  for (const h of diff.hunks) {
    for (const c of h.hunkContent) {
      if (c.type !== "change") continue;
      blocks.push({
        kind: c.deletions && c.additions ? "mod" : c.deletions ? "del" : "add",
        old: { at: c.deletionLineIndex, count: c.deletions },
        new: { at: c.additionLineIndex, count: c.additions },
      });
    }
  }
  return blocks;
}

/**
 * The aligned coordinate both columns scroll by: what the two-column layout
 * would show, every change as tall as its longer side. Unchanged lines move
 * both columns alike; inside a change the shorter side moves slower, and a
 * side with nothing there waits, so neither column ever jumps.
 */
export function alignment(blocks: Block[], oldLines: number, newLines: number): Segment[] {
  const out: Segment[] = [];
  let v = 0;
  let o = 0;
  let n = 0;
  const push = (dv: number, dO: number, dN: number) => {
    if (dv <= 0) return;
    out.push({ v0: v, v1: v + dv, o0: o, o1: o + dO, n0: n, n1: n + dN });
    v += dv;
    o += dO;
    n += dN;
  };
  for (const b of blocks) {
    const same = b.old.at - o;
    push(same, same, same);
    push(Math.max(b.old.count, b.new.count), b.old.count, b.new.count);
  }
  const rest = Math.max(oldLines - o, newLines - n);
  push(rest, oldLines - o, newLines - n);
  return out;
}

/** The aligned coordinate's length. */
export const alignedLength = (segments: Segment[]) => segments.at(-1)?.v1 ?? 0;

/** The segment holding aligned position `v`. */
export const findSegment = (segments: Segment[], v: number) => find(segments, (x) => x.v1 > v) ?? segments.at(-1);

/** A side's line position at aligned position `v`. */
export function sideAt(segments: Segment[], v: number, side: "old" | "new"): number {
  const s = findSegment(segments, v);
  if (!s) return v;
  const [a, b] = side === "old" ? [s.o0, s.o1] : [s.n0, s.n1];
  const t = Math.min(1, Math.max(0, (v - s.v0) / (s.v1 - s.v0)));
  return a + t * (b - a);
}

/** The aligned position of a side's line position (the start of a change where that side has no lines). */
export function alignedAt(segments: Segment[], line: number, side: "old" | "new"): number {
  const [lo, hi] = side === "old" ? (["o0", "o1"] as const) : (["n0", "n1"] as const);
  // the first segment ending past `line` starts at or before it, so it has lines on this side
  const s = find(segments, (x) => x[hi] > line) ?? segments.at(-1);
  if (!s) return line;
  if (s[hi] === s[lo]) return s.v1;
  return s.v0 + ((line - s[lo]) / (s[hi] - s[lo])) * (s.v1 - s.v0);
}

/** The first segment for which `pred` holds (segments are sorted, `pred` turns true once). */
function find(segments: Segment[], pred: (s: Segment) => boolean) {
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(segments[mid])) hi = mid;
    else lo = mid + 1;
  }
  return segments[lo];
}

/**
 * Call `onChange` when a column or what it holds changes size: the scroller
 * itself (its width), and its content, whose height grows or shrinks as
 * rows wrap or comment threads open. Returns the function that stops watching.
 */
export function observeColumns(columns: HTMLElement[], onChange: () => void) {
  const resize = new ResizeObserver(onChange);
  const watch = () => {
    resize.disconnect();
    for (const c of columns) {
      resize.observe(c);
      for (const k of c.children) resize.observe(k);
    }
  };
  const mutation = new MutationObserver(watch);
  for (const c of columns) mutation.observe(c, { childList: true });
  watch();
  return () => {
    resize.disconnect();
    mutation.disconnect();
  };
}

/**
 * Whether a wheel turn over `path` (an event's composed path) belongs to an
 * element inside the column that can still scroll that way, such as a comment
 * box: the column's own sync leaves it alone.
 */
export function scrollsInside(path: EventTarget[], column: HTMLElement, dy: number) {
  for (const n of path) {
    if (n === column) return false;
    if (!(n instanceof HTMLElement) || n.scrollHeight <= n.clientHeight) continue;
    const overflow = getComputedStyle(n).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    if (dy > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0) return true;
  }
  return false;
}

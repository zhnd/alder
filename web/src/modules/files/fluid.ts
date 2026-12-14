import type { ChangeContent, ContextContent, FileDiffMetadata, Hunk } from "@pierre/diffs";

/**
 * The fluid diff layout (Kaleidoscope's "Fluid"): the old and the new file in
 * two columns that are not padded to line up, scrolled together, with lines
 * in a gutter between them joining each change's two sides.
 *
 * Positions are in lines, 0-based: line index `i` is file line `i + 1`, and a
 * position between lines is a fraction. Each column's ruler turns them into
 * pixels (lines wrap and fold, so rows differ in height).
 */

export type ChangeKind = "add" | "del" | "mod";

/** One change: `count` lines from line index `at` on each side (0 lines: the place it was removed from or goes to). */
export type Block = { kind: ChangeKind; old: { at: number; count: number }; new: { at: number; count: number } };

/** A stretch of the aligned coordinate and the lines it covers on each side. */
type Segment = { v0: number; v1: number; o0: number; o1: number; n0: number; n1: number };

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

/** Which lines of one side's file the diff changed (1) or keeps (0). */
function changedMask(diff: FileDiffMetadata, side: "old" | "new") {
  const lines = side === "old" ? diff.deletionLines : diff.additionLines;
  const changed = new Uint8Array(lines.length);
  for (const h of diff.hunks)
    for (const c of h.hunkContent) {
      if (c.type !== "change") continue;
      const [at, count] = side === "old" ? [c.deletionLineIndex, c.deletions] : [c.additionLineIndex, c.additions];
      changed.fill(1, at, at + count);
    }
  return changed;
}

/**
 * The file's line number (1-based) of each unchanged line, in order: what
 * line k of a one-sided column's "deletions" side (its unchanged lines,
 * counted alone, see `oneSided`) is in the file.
 */
export function keptLineNumbers(diff: FileDiffMetadata, side: "old" | "new"): Uint32Array {
  const changed = changedMask(diff, side);
  const out = new Uint32Array(changed.length);
  let k = 0;
  for (let i = 0; i < changed.length; i++) if (!changed[i]) out[k++] = i + 1;
  return out.subarray(0, k);
}

/**
 * One column of the fluid layout as a diff of its own: this side's file
 * without its changed lines, to the whole file. Drawn in one column
 * (unified), its changed lines are the "added" ones and every line keeps its
 * number on this side; unchanged regions fold behind "N 行未修改" like any
 * diff. The hunks are the real diff's, so both columns fold the same lines,
 * including around a change this side has no lines of.
 */
export function oneSided(diff: FileDiffMetadata, side: "old" | "new", cacheKey: string): FileDiffMetadata {
  const lines = side === "old" ? diff.deletionLines : diff.additionLines;
  // the file without its changed lines, and where each line of the file falls in it
  const changed = changedMask(diff, side);
  const kept: string[] = [];
  const before = new Uint32Array(lines.length + 1); // unchanged lines before index i
  for (let i = 0; i < lines.length; i++) {
    before[i + 1] = before[i] + (changed[i] ? 0 : 1);
    if (!changed[i]) kept.push(lines[i]);
  }
  let row = 0;
  const hunks: Hunk[] = diff.hunks.map((h) => {
    const [start, count, index] =
      side === "old"
        ? [h.deletionStart, h.deletionCount, h.deletionLineIndex]
        : [h.additionStart, h.additionCount, h.additionLineIndex];
    const content: (ContextContent | ChangeContent)[] = [];
    let added = 0;
    for (const c of h.hunkContent) {
      const at = side === "old" ? c.deletionLineIndex : c.additionLineIndex;
      const n = c.type === "context" ? c.lines : side === "old" ? c.deletions : c.additions;
      if (!n) continue;
      const last = content.at(-1);
      if (c.type === "context") {
        if (last?.type === "context") last.lines += n;
        else content.push({ type: "context", lines: n, additionLineIndex: at, deletionLineIndex: before[at] });
      } else {
        added += n;
        content.push({
          type: "change",
          additions: n,
          additionLineIndex: at,
          deletions: 0,
          deletionLineIndex: before[at],
        });
      }
    }
    row += h.collapsedBefore;
    const hunk: Hunk = {
      collapsedBefore: h.collapsedBefore,
      additionStart: start,
      additionCount: count,
      additionLines: added,
      additionLineIndex: index,
      deletionStart: before[index] + 1,
      deletionCount: count - added,
      deletionLines: 0,
      deletionLineIndex: before[index],
      hunkContent: content,
      hunkSpecs: `@@ -${before[index] + 1},${count - added} +${start},${count} @@\n`,
      splitLineStart: row,
      splitLineCount: count,
      unifiedLineStart: row,
      unifiedLineCount: count,
      noEOFCRDeletions: false,
      noEOFCRAdditions: side === "old" ? h.noEOFCRDeletions : h.noEOFCRAdditions,
    };
    row += count;
    return hunk;
  });
  return {
    name: diff.name,
    type: "change",
    hunks,
    splitLineCount: lines.length,
    unifiedLineCount: lines.length,
    isPartial: false,
    deletionLines: kept,
    additionLines: lines,
    deletionCharacterCount: kept.reduce((n, l) => n + l.length, 0),
    additionCharacterCount: lines.reduce((n, l) => n + l.length, 0),
    cacheKey,
  };
}

/** A stretch of a column's lines (1-based, inclusive) that can fold: between two hunks, or before the first or after the last. */
export type Gap = { from: number; to: number };

/** Where a column can fold: the lines outside the diff's hunks, in order. */
export function foldGaps(diff: FileDiffMetadata, side: "old" | "new"): Gap[] {
  const lines = side === "old" ? diff.deletionLines.length : diff.additionLines.length;
  const gaps: Gap[] = [];
  let next = 1;
  for (const h of diff.hunks) {
    const [start, count] = side === "old" ? [h.deletionStart, h.deletionCount] : [h.additionStart, h.additionCount];
    // a hunk with no lines on this side starts after the line it sits under
    const first = count ? start : start + 1;
    if (first > next) gaps.push({ from: next, to: first - 1 });
    next = Math.max(next, first + count);
  }
  if (next <= lines) gaps.push({ from: next, to: lines });
  return gaps;
}

/** Past this many changed lines in a column, its lines are not tinted: the style would grow to megabytes and slow every row. */
const MAX_TINTED = 10_000;

const TINT: Record<ChangeKind, string> = { add: "--git-add", del: "--git-del", mod: "--git-mod" };
const SIGN: Record<ChangeKind, string> = { add: "+", del: "−", mod: "~" };

/**
 * The style that marks one column's changed lines, injected into its code
 * view: the views take no per-line decorations, but every row carries its
 * line number (`data-line` on the code, `data-column-number` on the number).
 */
export function changedLinesCss(blocks: Block[], side: "old" | "new", indicators: "bars" | "classic"): string {
  const lines: Record<ChangeKind, number[]> = { add: [], del: [], mod: [] };
  let total = 0;
  for (const b of blocks) {
    const { at, count } = b[side];
    total += count;
    if (total > MAX_TINTED) return "";
    for (let i = 0; i < count; i++) lines[b.kind].push(at + i + 1);
  }
  // room on the left of every line number for the + − ~ signs
  let css = indicators === "classic" ? "pre [data-column-number]{position:relative;padding-left:16px}" : "";
  for (const kind of ["add", "del", "mod"] as const) {
    const list = lines[kind];
    if (!list.length) continue;
    const color = `var(${TINT[kind]})`;
    const tint = `color-mix(in srgb, ${color} var(--alder-line-alpha, 12%), transparent)`;
    const code = list.map((n) => `[data-line="${n}"]`).join(",");
    const gutter = list.map((n) => `[data-column-number="${n}"]`).join(",");
    css += `pre :is(${code}){background-color:${tint}}`;
    css += `pre :is(${gutter}){background-color:${tint};color:${color}}`;
    css +=
      indicators === "classic"
        ? `pre :is(${gutter})::before{content:"${SIGN[kind]}";position:absolute;left:6px;color:${color}}`
        : `pre :is(${gutter}){box-shadow:inset 3px 0 0 ${color}}`;
  }
  return css;
}

/** What the fluid layout asks of a code view: the position of its lines, and which are folded away. */
type LineView = {
  getScrollTargetRect?(target: {
    type: "line";
    id: string;
    lineNumber: number;
    /** Each column is a one-sided diff whose lines are all on its "additions" side. */
    side?: "additions";
  }): { top: number; height: number } | undefined;
  getRenderedItems?(): { instance: unknown }[];
};

type Folds = {
  isLineInCollapsedContext?(lineNumber: number, side?: "additions"): boolean;
  /** The diff the view lays out: the one about to be drawn, else the drawn one. */
  getLayoutDiff?(): { additionLines: unknown[]; hunks: unknown[] } | undefined;
};

/** Where one column's lines are: the top of line position `i` (a fraction between lines), in its scroll content. */
export type Ruler = {
  lineTop(i: number): number;
  /** `lineTop` of many positions at once, in ascending order: far fewer questions to the view (see `columnRuler`). */
  lineTops(positions: ArrayLike<number>): Float64Array;
  lines: number;
};

/** Measured offsets between the code view's line positions and its drawn rows, by column. */
const offsets = new WeakMap<HTMLElement, number>();

/** Height given to a fold bar at the very end, where no line follows it to measure against. */
const FOLD_BAR = 32;

/**
 * A column's ruler. Lines wrap, so their heights differ: the code view knows
 * every line's position (estimated for lines not drawn yet, exact once they
 * are). Its positions sit a fixed distance from the drawn rows, measured once
 * from a row the first time (the column has not scrolled yet then: right
 * after a jump, the rows are still where they were). Lines folded away into
 * "N 行未修改" share the space between the lines around the fold: the fold
 * bar's. Null until a row is drawn, and while the view lays out another
 * version of the file or one with no change left.
 */
export function columnRuler(
  scroller: HTMLElement,
  view: LineView | undefined,
  id: string,
  gaps: Gap[],
  lines: number,
  lineHeight: number,
): Ruler | null {
  // a column with no lines has nothing to measure: everything is at its top
  if (lines === 0) return { lines, lineTop: () => 0, lineTops: (ps) => new Float64Array(ps.length) };
  const folds = view?.getRenderedItems?.()[0]?.instance as Folds | undefined;
  // The view places a line only within a diff it lays out that has a hunk.
  // Right after the file changes (or the page reloads code) it may still
  // hold another version, or none yet, and once the last change is undone
  // there is no hunk: it warns about every line asked for. Not ready then.
  const laid = folds?.getLayoutDiff?.();
  if (laid?.additionLines.length !== lines || laid.hunks.length === 0) return null;
  const rect = (n: number) => view?.getScrollTargetRect?.({ type: "line", id, lineNumber: n, side: "additions" });
  let offset = offsets.get(scroller);
  if (offset === undefined) {
    const row = scroller.querySelector("diffs-container")?.shadowRoot?.querySelector<HTMLElement>("[data-line]");
    if (!row) return null;
    const line = Number(row.dataset.line);
    const at = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const r = rect(line);
    // without the view's positions, rows are one height: a guess, measured again next time
    offset = r ? at - r.top : at - (line - 1) * lineHeight;
    if (r) offsets.set(scroller, offset);
  }
  const base = offset;
  const folded = (n: number) => !!folds?.isLineInCollapsedContext?.(n, "additions");
  // the fold holding line `n`: folded lines lie in one stretch of one gap (a
  // gap unfolds from its ends), so its edges are found by halving inside it
  const gapOf = (n: number) => {
    let lo = 0;
    let hi = gaps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (gaps[mid].to < n) lo = mid + 1;
      else if (gaps[mid].from > n) hi = mid - 1;
      else return gaps[mid];
    }
    return undefined;
  };
  // the nearest shown line from folded line `n` going `dir` (0 or lines + 1 past the ends)
  const shown = (n: number, dir: 1 | -1) => {
    const gap = gapOf(n);
    if (!gap) return n + dir;
    // the edge lies between `n` (folded) and the gap's end plus one (shown, or past the file)
    let lo = n;
    let hi = dir > 0 ? gap.to + 1 : gap.from - 1;
    while (Math.abs(hi - lo) > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (folded(mid)) lo = mid;
      else hi = mid;
    }
    return hi;
  };
  // A line the view gives no position for (its very last one, at times) sits
  // right below the nearest line above that has one.
  const top = (n: number): number => {
    for (let k = n; k >= Math.max(1, n - 64); k--) {
      const r = rect(k);
      if (r) return base + r.top + (k === n ? 0 : r.height + (n - k - 1) * lineHeight);
    }
    return base + (n - 1) * lineHeight;
  };
  const bottom = (n: number) => {
    const r = rect(n);
    return r ? base + r.top + r.height : top(n) + lineHeight;
  };
  // the top of line `n` (1-based); a folded line takes its share of the fold
  const start = (n: number) => {
    if (!folded(n)) return top(n);
    const p = shown(n, -1);
    const q = shown(n, 1);
    const from = p >= 1 ? bottom(p) : base;
    const to = q <= lines ? top(q) : from + FOLD_BAR;
    return from + ((n - p - 1) / (q - p - 1)) * (to - from);
  };
  // the bottom of the last line (a fold at the end ends with its bar)
  const end = () => {
    if (!folded(lines)) return bottom(lines);
    const p = shown(lines, -1);
    return (p >= 1 ? bottom(p) : base) + FOLD_BAR;
  };
  // the top of position `i` from the tops of lines (`startOf`) and the end
  const position = (i: number, startOf: (n: number) => number, endTop: () => number) => {
    if (i >= lines) return endTop() + (i - lines) * lineHeight;
    const at = Math.max(0, Math.floor(i));
    const from = startOf(at + 1);
    const to = at + 1 < lines ? startOf(at + 2) : endTop();
    return from + (i - at) * (to - from);
  };
  // how many fold gaps start at or before line `n`
  const gapsUpTo = (n: number) => {
    let lo = 0;
    let hi = gaps.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (gaps[mid].from <= n) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return {
    lines,
    lineTop: (i) => position(i, start, end),
    // Asking the view where a line is walks its rows from a checkpoint, so a
    // diff with tens of thousands of changes took seconds to ask about every
    // change. Outside the fold gaps every row is at least a line tall (wrapped
    // lines, comments and markers only add), so when two measured lines are
    // exactly that many lines apart, every line between them is one line tall
    // and its top follows; otherwise the stretch is halved and measured again.
    // Only lines in gaps (folded ones share their fold bar) are asked one by one.
    lineTops(positions) {
      // the lines whose tops the positions need, ascending
      const wanted = new Set<number>();
      for (let k = 0; k < positions.length; k++) {
        const i = positions[k];
        if (i >= lines) continue;
        const at = Math.max(0, Math.floor(i));
        wanted.add(at + 1);
        if (at + 1 < lines) wanted.add(at + 2);
      }
      const need = Float64Array.from(wanted).sort();
      const tops = new Float64Array(need.length);
      const inGap = (n: number) => !!gapOf(n);
      // tops `a` and `b` are measured: fill the lines between them
      const fill = (a: number, b: number) => {
        if (b - a < 2) return;
        if (Math.abs(tops[b] - tops[a] - (need[b] - need[a]) * lineHeight) < 0.5) {
          for (let k = a + 1; k < b; k++) tops[k] = tops[a] + (need[k] - need[a]) * lineHeight;
          return;
        }
        const m = (a + b) >> 1;
        tops[m] = top(need[m]);
        fill(a, m);
        fill(m, b);
      };
      // runs of lines with no gap between them: measure their ends, fill the rest
      let first = 0;
      for (let k = 0; k < need.length; k++) {
        const n = need[k];
        const next = need[k + 1];
        const joins = next !== undefined && !inGap(n) && gapsUpTo(n) === gapsUpTo(next);
        if (joins) continue;
        if (first === k) tops[k] = start(n);
        else {
          tops[first] = top(need[first]);
          tops[k] = top(n);
          fill(first, k);
        }
        first = k + 1;
      }
      const at = new Map<number, number>();
      for (let k = 0; k < need.length; k++) at.set(need[k], tops[k]);
      let last: number | undefined;
      const endTop = () => {
        last ??= end();
        return last;
      };
      const out = new Float64Array(positions.length);
      for (let k = 0; k < positions.length; k++) out[k] = position(positions[k], (n) => at.get(n) ?? start(n), endTop);
      return out;
    },
  };
}

/**
 * Call `onChange` when a column or what it holds changes size: the scroller
 * itself (its width), and its content, whose height the code view sets as
 * rows are measured and as a comment thread under a line grows or shrinks.
 * Returns the function that stops watching.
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
  // the code view may replace its content element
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

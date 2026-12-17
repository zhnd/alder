import type { Blame } from "@/api";
import type { GutterDiffKind } from "@/components/code-surface/viewport-code";
import { formatTime, type TimeFormat } from "@/lib/time";

/** What the end of a line says about its last change: who, when and the commit's summary. */
export function blameText(blame: Blame, line: number, format: TimeFormat): string | null {
  const hit = blame.ranges.find(([start, count]) => line >= start && line < start + count);
  const info = hit && blame.commits[hit[2]];
  if (!info) return null;
  if (info.uncommitted) return "尚未提交的改动";
  return `${info.author}，${formatTime(info.time, format)} · ${info.summary}`;
}

const MAX_GUTTER_LINES = 10_000;

/**
 * VS Code / WebStorm style thin Git gutter bars for source-view files, built
 * from Rust's `[oldStart, oldEnd, newStart, newEnd]` change blocks (0-based).
 */
export function gutterDiffCss(blocks: readonly [number, number, number, number][] | undefined): string {
  if (!blocks || blocks.length === 0) return "";
  const added: number[] = [];
  const modified: number[] = [];
  const deletedBelow: number[] = [];
  let deletedAtTop = false;
  let total = 0;
  for (const [o0, o1, n0, n1] of blocks) {
    const oldCount = o1 - o0;
    const newCount = n1 - n0;
    if (newCount === 0 && oldCount > 0) {
      if (n0 === 0) deletedAtTop = true;
      else deletedBelow.push(n0);
      total++;
    } else if (oldCount === 0 && newCount > 0) {
      total += newCount;
      if (total > MAX_GUTTER_LINES) return "";
      for (let i = n0; i < n1; i++) added.push(i + 1);
    } else if (newCount > 0) {
      total += newCount;
      if (total > MAX_GUTTER_LINES) return "";
      for (let i = n0; i < n1; i++) modified.push(i + 1);
    }
  }
  let css = "";
  if (added.length) {
    const sel = added.map((n) => `[data-column-number="${n}"]`).join(",");
    css += `pre :is(${sel}){box-shadow:inset 3px 0 0 var(--git-add)}`;
  }
  if (modified.length) {
    const sel = modified.map((n) => `[data-column-number="${n}"]`).join(",");
    css += `pre :is(${sel}){box-shadow:inset 3px 0 0 var(--git-mod)}`;
  }
  if (deletedAtTop) {
    css += `pre [data-column-number="1"]{box-shadow:inset 0 2px 0 var(--git-del)}`;
  }
  if (deletedBelow.length) {
    const sel = deletedBelow.map((n) => `[data-column-number="${n}"]`).join(",");
    css += `pre :is(${sel}){box-shadow:inset 0 -2px 0 var(--git-del)}`;
  }
  return css;
}

/** 1-based line → Git gutter bar kind for ViewportCode (O(visible lines), no CSS string injection). */
export function gutterDiffMap(
  blocks: readonly [number, number, number, number][] | undefined,
): Map<number, GutterDiffKind> {
  const map = new Map<number, GutterDiffKind>();
  if (!blocks || blocks.length === 0) return map;
  let total = 0;
  for (const [o0, o1, n0, n1] of blocks) {
    const oldCount = o1 - o0;
    const newCount = n1 - n0;
    if (newCount === 0 && oldCount > 0) {
      map.set(n0 === 0 ? 1 : n0, n0 === 0 ? "del-top" : "del-below");
      total++;
    } else if (oldCount === 0 && newCount > 0) {
      total += newCount;
      if (total > MAX_GUTTER_LINES) return new Map();
      for (let i = n0; i < n1; i++) map.set(i + 1, "add");
    } else if (newCount > 0) {
      total += newCount;
      if (total > MAX_GUTTER_LINES) return new Map();
      for (let i = n0; i < n1; i++) map.set(i + 1, "mod");
    }
  }
  return map;
}

/** 1-based start line of each change block in source view, for F7 / Shift+F7 navigation. */
export function gutterDiffStops(blocks: readonly [number, number, number, number][] | undefined): number[] {
  if (!blocks || blocks.length === 0) return [];
  return blocks.map(([, , n0, n1]) => (n1 > n0 ? n0 + 1 : Math.max(1, n0)));
}

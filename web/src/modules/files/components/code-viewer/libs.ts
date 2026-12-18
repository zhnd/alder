import type { GutterDiffKind } from "@/components/code-surface/viewport-code";
import { computeGutterWidth } from "@/components/code-surface/viewport-code/libs";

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

/** Find the index of the change block covering 1-based `lineNumber` in source view (or `-1`). */
export function findBlockAtLine(
  blocks: readonly [number, number, number, number][] | undefined,
  lineNumber: number,
): number {
  if (!blocks || blocks.length === 0 || lineNumber <= 0) return -1;
  const idx0 = lineNumber - 1;
  for (let i = 0; i < blocks.length; i++) {
    const [, , n0, n1] = blocks[i];
    if (n1 > n0) {
      if (idx0 >= n0 && idx0 < n1) return i;
    } else {
      const markerLine = n0 === 0 ? 1 : n0;
      if (lineNumber === markerLine) return i;
    }
  }
  return -1;
}

/**
 * Compute the scrollTop for `EditableCodeView` so a clicked line stays at the exact
 * same vertical offset inside the viewport as it had in `ViewportCode` (zero scroll jump).
 * Preserves `scrollTop = 0` when the user was already at the top of the file.
 */
export function computeAlignedEditScrollTop(
  currentScrollTop: number,
  savedScrollTop: number,
  actualLineOffsetY: number | null,
  savedLineOffsetY: number | null,
): number {
  if (savedScrollTop <= 0) return 0;
  if (actualLineOffsetY === null || savedLineOffsetY === null) return Math.max(0, savedScrollTop);
  return Math.max(0, Math.round(currentScrollTop + (actualLineOffsetY - savedLineOffsetY)));
}

/**
 * Align `EditableCodeView` (`@pierre/diffs` Shadow DOM) padding and gutter metrics
 * identically to `ViewportCode` so entering edit mode causes zero horizontal or vertical shift.
 */
export function buildEditSurfaceCss(
  baseCss: string,
  lineCount: number,
  canComment: boolean,
  gutterCss: string,
): string {
  const digits = Math.max(3, String(Math.max(1, lineCount)).length);
  const gutterWidth = computeGutterWidth(digits, canComment);
  const alignmentCss = `
[data-code] {
  padding-top: 8px;
  padding-bottom: 8px;
}
[data-gutter] [data-column-number],
[data-gutter] [data-gutter-buffer] {
  box-sizing: border-box;
  min-width: ${gutterWidth};
  padding-left: 8px;
  padding-right: 12px;
  border-right: 0;
}
[data-line] {
  padding-left: 8px;
  padding-right: 20px;
}`;
  return gutterCss ? `${baseCss}\n${alignmentCss}\n${gutterCss}` : `${baseCss}\n${alignmentCss}`;
}

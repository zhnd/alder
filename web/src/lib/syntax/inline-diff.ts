/**
 * On-demand visible-line inline diff & span intersection.
 *
 * Computes word-level or char-level changed ranges ONLY for modified line pairs
 * currently rendered in the viewport (~10–30 lines), keeping retained memory at 0.
 */

export type SpanRange = readonly [start: number, end: number];

/** Skip quadratic LCS on pathological minified lines. */
const MAX_INLINE_DIFF_LENGTH = 1_000;
const MAX_TOKENS = 256;
const MAX_INLINE_CACHE = 256;

type InlineDiffResult = { oldRanges: SpanRange[]; newRanges: SpanRange[] };
const EMPTY_INLINE_DIFF: InlineDiffResult = Object.freeze({ oldRanges: [], newRanges: [] });
const inlineDiffCache = new Map<string, InlineDiffResult>();

const WORD_TOKEN_RE = /[A-Za-z0-9_$]+|\s+|[^\sA-Za-z0-9_$]/gu;

function tokenizeUnits(line: string, mode: "word" | "char"): { text: string; start: number; end: number }[] {
  if (mode === "char") {
    const out: { text: string; start: number; end: number }[] = [];
    for (let i = 0; i < line.length; i++) {
      const code = line.charCodeAt(i);
      const step = code >= 0xd800 && code <= 0xdbff && i + 1 < line.length ? 2 : 1;
      out.push({ text: line.slice(i, i + step), start: i, end: i + step });
      if (step === 2) i++;
    }
    return out;
  }
  const out: { text: string; start: number; end: number }[] = [];
  for (const m of line.matchAll(WORD_TOKEN_RE)) {
    const start = m.index ?? 0;
    out.push({ text: m[0], start, end: start + m[0].length });
  }
  return out;
}

function mergeRanges(ranges: SpanRange[]): SpanRange[] {
  if (ranges.length <= 1) return ranges;
  const merged: [number, number][] = [[ranges[0][0], ranges[0][1]]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const [s, e] = ranges[i];
    if (s <= prev[1]) prev[1] = Math.max(prev[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/**
 * Compute changed UTF-16 ranges `[start, end]` on `oldLine` and `newLine`.
 * Only invoked for visible paired deletion/addition lines.
 */
export function computeInlineDiff(oldLine: string, newLine: string, mode: "word" | "char" | "none"): InlineDiffResult {
  if (mode === "none" || oldLine === newLine) return EMPTY_INLINE_DIFF;
  if (oldLine.length > MAX_INLINE_DIFF_LENGTH || newLine.length > MAX_INLINE_DIFF_LENGTH) {
    return EMPTY_INLINE_DIFF;
  }

  const cacheKey = `${mode}\0${oldLine}\0${newLine}`;
  const cached = inlineDiffCache.get(cacheKey);
  if (cached !== undefined) {
    inlineDiffCache.delete(cacheKey);
    inlineDiffCache.set(cacheKey, cached);
    return cached;
  }

  const result = computeInlineDiffUncached(oldLine, newLine, mode);
  if (inlineDiffCache.size >= MAX_INLINE_CACHE) {
    const oldest = inlineDiffCache.keys().next().value;
    if (oldest !== undefined) inlineDiffCache.delete(oldest);
  }
  inlineDiffCache.set(cacheKey, result);
  return result;
}

function computeInlineDiffUncached(oldLine: string, newLine: string, mode: "word" | "char"): InlineDiffResult {
  const a = tokenizeUnits(oldLine, mode);
  const b = tokenizeUnits(newLine, mode);

  // Trim shared prefix and suffix in O(n) before running LCS on the changed middle
  let p = 0;
  const minLen = Math.min(a.length, b.length);
  while (p < minLen && a[p].text === b[p].text) p++;
  let s = 0;
  while (s < minLen - p && a[a.length - 1 - s].text === b[b.length - 1 - s].text) s++;

  const aMid = a.slice(p, a.length - s);
  const bMid = b.slice(p, b.length - s);
  if (aMid.length === 0 && bMid.length === 0) return { oldRanges: [], newRanges: [] };

  // Fallback for very dense lines: highlight the entire differing middle span
  if (aMid.length === 0 || bMid.length === 0 || aMid.length > MAX_TOKENS || bMid.length > MAX_TOKENS) {
    return {
      oldRanges: aMid.length > 0 ? [[aMid[0].start, aMid[aMid.length - 1].end]] : [],
      newRanges: bMid.length > 0 ? [[bMid[0].start, bMid[bMid.length - 1].end]] : [],
    };
  }

  // Standard DP LCS over the trimmed middle slice (bounded by 256×256 Uint16Array = 128 KB max)
  const m = aMid.length;
  const n = bMid.length;
  const cols = n + 1;
  const dp = new Uint16Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const row = i * cols;
    const nextRow = (i + 1) * cols;
    const ai = aMid[i].text;
    for (let j = n - 1; j >= 0; j--) {
      dp[row + j] = ai === bMid[j].text ? dp[nextRow + j + 1] + 1 : Math.max(dp[nextRow + j], dp[row + j + 1]);
    }
  }

  const oldRaw: SpanRange[] = [];
  const newRaw: SpanRange[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aMid[i].text === bMid[j].text) {
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      oldRaw.push([aMid[i].start, aMid[i].end]);
      i++;
    } else {
      newRaw.push([bMid[j].start, bMid[j].end]);
      j++;
    }
  }
  while (i < m) {
    oldRaw.push([aMid[i].start, aMid[i].end]);
    i++;
  }
  while (j < n) {
    newRaw.push([bMid[j].start, bMid[j].end]);
    j++;
  }

  return { oldRanges: mergeRanges(oldRaw), newRanges: mergeRanges(newRaw) };
}

/**
 * Bitmask flags carried by each 4-stride flat segment `[start, end, tokenId, flags]`.
 */
export const MARK_DIFF = 1;
export const MARK_SEARCH = 2;
export const MARK_SEARCH_CURRENT = 4;

/**
 * Intersect flat `[start, end, tokenId, ...]` syntax runs with optional sorted highlight
 * ranges (inline diff emphasis, search hits, active search hit) into flat 4-stride tuples
 * `[start, end, tokenId, flags, ...]`.
 */
export function mergeTokenMarks(
  runs: readonly number[],
  diffMarks?: readonly SpanRange[],
  searchMarks?: readonly SpanRange[],
  currentSearch?: SpanRange | null,
): number[] {
  const hasDiff = !!diffMarks && diffMarks.length > 0;
  const hasSearch = !!searchMarks && searchMarks.length > 0;
  const hasCurrent = !!currentSearch;

  if (!hasDiff && !hasSearch && !hasCurrent) {
    const out = new Array<number>((runs.length / 3) * 4);
    for (let i = 0, w = 0; i < runs.length; i += 3) {
      out[w++] = runs[i];
      out[w++] = runs[i + 1];
      out[w++] = runs[i + 2];
      out[w++] = 0;
    }
    return out;
  }

  // Collect all unique sorted boundary offsets across runs and marks
  const cuts = new Set<number>();
  for (let i = 0; i < runs.length; i += 3) {
    cuts.add(runs[i]);
    cuts.add(runs[i + 1]);
  }
  if (diffMarks) for (const [s, e] of diffMarks) cuts.add(s).add(e);
  if (searchMarks) for (const [s, e] of searchMarks) cuts.add(s).add(e);
  if (currentSearch) cuts.add(currentSearch[0]).add(currentSearch[1]);

  const points = [...cuts].sort((x, y) => x - y);
  const out: number[] = [];
  let ri = 0;
  let di = 0;
  let si = 0;

  for (let p = 0; p + 1 < points.length; p++) {
    const start = points[p];
    const end = points[p + 1];
    if (end <= start) continue;

    while (ri < runs.length && runs[ri + 1] <= start) ri += 3;
    if (ri >= runs.length || runs[ri] > start) continue;
    const tokenId = runs[ri + 2];

    let flags = 0;
    if (diffMarks) {
      while (di < diffMarks.length && diffMarks[di][1] <= start) di++;
      if (di < diffMarks.length && diffMarks[di][0] <= start && diffMarks[di][1] >= end) flags |= MARK_DIFF;
    }
    if (searchMarks) {
      while (si < searchMarks.length && searchMarks[si][1] <= start) si++;
      if (si < searchMarks.length && searchMarks[si][0] <= start && searchMarks[si][1] >= end) flags |= MARK_SEARCH;
    }
    if (currentSearch && currentSearch[0] <= start && currentSearch[1] >= end) {
      flags |= MARK_SEARCH_CURRENT;
    }
    out.push(start, end, tokenId, flags);
  }
  return out;
}

import { localizeRegexError } from "@/lib/regex-error";
import type { SpanRange } from "@/lib/syntax";

export type FindOptions = {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type FindLineRange = {
  /** 0-based inclusive start line index. */
  start: number;
  /** 0-based inclusive end line index. */
  end: number;
};

export type FindMatch = {
  /** 0-based index into the searchable lines array. */
  lineIndex: number;
  start: number;
  end: number;
};

export type FindResults = {
  matches: FindMatch[];
  byLine: Map<number, SpanRange[]>;
  invalidRegex: boolean;
  regexError: string | null;
  truncated: boolean;
};

export type OverviewTick = {
  /** Percentage `[0, 100]` from the top of the overview track. */
  topPct: number;
  /** First match index represented by this tick, for click-to-jump. */
  matchIndex: number;
  /** True when the active match falls inside this bucket. */
  active: boolean;
};

export type OverviewMarkerKind = "addition" | "deletion" | "modified" | "comment";

export type OverviewMarker = {
  /** Top edge percentage `[0, 100]` along the overview track. */
  topPct: number;
  /** Height percentage `[0, 100]` along the overview track (at least 1 tick). */
  heightPct: number;
  /** First row index covered by this marker, for click-to-jump. */
  rowIndex: number;
  kind: OverviewMarkerKind;
};

export const MAX_FIND_MATCHES = 10_000;
const MAX_SELECTION_SEED_LEN = 200;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Compile a search `RegExp` matching VS Code's semantics:
 * - Whole word uses Unicode-aware lookarounds (`\p{L}\p{N}_`) and only enforces
 *   a word boundary on sides where the query starts/ends with a word character
 *   (or always in regex mode), so searching `$foo` or `@tag` with Whole Word works.
 */
export function buildFindRegex(opts: FindOptions): { regex: RegExp | null; error: string | null } {
  if (!opts.query) return { regex: null, error: null };

  let pattern = opts.regex ? opts.query : escapeRegex(opts.query);
  if (opts.wholeWord) {
    if (opts.regex) {
      pattern = `(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`;
    } else {
      const startWord = WORD_CHAR_RE.test(opts.query[0] ?? "");
      const endWord = WORD_CHAR_RE.test(opts.query[opts.query.length - 1] ?? "");
      const prefix = startWord ? "(?<![\\p{L}\\p{N}_])" : "";
      const suffix = endWord ? "(?![\\p{L}\\p{N}_])" : "";
      pattern = `${prefix}(?:${pattern})${suffix}`;
    }
  }

  const flags = opts.matchCase ? "gu" : "giu";
  try {
    return { regex: new RegExp(pattern, flags), error: null };
  } catch (err) {
    // Fallback without `u` flag if a user wrote a legacy JS regex escape like `\d` or `\-`
    if (opts.regex) {
      try {
        let fallback = opts.query;
        if (opts.wholeWord) fallback = `\\b(?:${fallback})\\b`;
        return { regex: new RegExp(fallback, opts.matchCase ? "g" : "gi"), error: null };
      } catch (err2) {
        return { regex: null, error: localizeRegexError(err2 instanceof Error ? err2.message : String(err2)) };
      }
    }
    return { regex: null, error: localizeRegexError(err instanceof Error ? err.message : String(err)) };
  }
}

/** Search a list of lines for matches under `opts`, optionally scoped to `lineRange`, capped at 10,000 hits. */
export function findInLines(
  lines: readonly string[],
  opts: FindOptions,
  lineRange?: FindLineRange | null,
): FindResults {
  const byLine = new Map<number, SpanRange[]>();
  const matches: FindMatch[] = [];
  if (!opts.query) return { matches, byLine, invalidRegex: false, regexError: null, truncated: false };

  const { regex: re, error } = buildFindRegex(opts);
  if (!re) {
    return { matches, byLine, invalidRegex: true, regexError: error, truncated: false };
  }

  const from = lineRange ? Math.max(0, Math.min(lineRange.start, lineRange.end)) : 0;
  const to = lineRange ? Math.min(lines.length - 1, Math.max(lineRange.start, lineRange.end)) : lines.length - 1;

  for (let i = from; i <= to; i++) {
    const line = lines[i];
    if (!line) continue;
    re.lastIndex = 0;
    for (;;) {
      const m = re.exec(line);
      if (m === null) break;
      if (m[0].length === 0) {
        if (re.lastIndex >= line.length) break;
        re.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      matches.push({ lineIndex: i, start, end });
      let arr = byLine.get(i);
      if (!arr) {
        arr = [];
        byLine.set(i, arr);
      }
      arr.push([start, end]);
      if (matches.length >= MAX_FIND_MATCHES) {
        return { matches, byLine, invalidRegex: false, regexError: null, truncated: true };
      }
    }
  }
  return { matches, byLine, invalidRegex: false, regexError: null, truncated: false };
}

/**
 * Pick the index of the first match at or after `anchorRow`, wrapping to 0 when
 * all matches appear above the current viewport. Keeps reading position stable
 * instead of yanking back to line 1 on every keystroke (VS Code / WebStorm).
 */
export function pickInitialMatchIndex(rowIndices: readonly number[], anchorRow: number): number {
  if (rowIndices.length === 0) return 0;
  if (anchorRow <= 0) return 0;
  let lo = 0;
  let hi = rowIndices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rowIndices[mid] < anchorRow) lo = mid + 1;
    else hi = mid;
  }
  return lo < rowIndices.length ? lo : 0;
}

/**
 * Bucket match row indices into at most `maxBuckets` compact overview ruler ticks
 * so files with 10,000 matches render smoothly with minimal DOM elements.
 */
export function computeOverviewTicks(
  matchRows: readonly number[],
  activeIndex: number,
  totalRows: number,
  maxBuckets = 120,
): OverviewTick[] {
  if (matchRows.length === 0 || totalRows <= 0) return [];
  const denom = Math.max(1, totalRows - 1);
  const buckets = new Map<number, OverviewTick>();
  const clampedActive = activeIndex >= 0 && activeIndex < matchRows.length ? activeIndex : -1;

  for (let i = 0; i < matchRows.length; i++) {
    const row = Math.max(0, Math.min(totalRows - 1, matchRows[i]));
    const frac = totalRows === 1 ? 0.5 : row / denom;
    const bucket = Math.min(maxBuckets - 1, Math.floor(frac * maxBuckets));
    const isActive = i === clampedActive;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, {
        topPct: Math.min(99, Math.max(0.5, frac * 100)),
        matchIndex: i,
        active: isActive,
      });
    } else if (isActive) {
      existing.active = true;
      existing.matchIndex = i;
      existing.topPct = Math.min(99, Math.max(0.5, frac * 100));
    }
  }
  return [...buckets.values()];
}

/**
 * Extract a clean single-line selection seed from the active DOM selection
 * inside `container` (used on `⌘F` / `⌘E`, matching VS Code & WebStorm).
 */
export function extractSelectionSeed(container: HTMLElement | null): string | null {
  if (!container || typeof window === "undefined") return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const raw = sel.toString();
  if (!raw || raw.includes("\n") || raw.includes("\r")) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SELECTION_SEED_LEN) return null;
  return raw;
}

/** Format a macOS shortcut hint string for Windows/Linux when not on macOS. */
export function formatFindShortcut(macHint: string): string {
  if (typeof document === "undefined" || document.documentElement.dataset.platform === "macos") {
    return macHint;
  }
  return macHint.replaceAll("⌥⌘", "Alt+").replaceAll("⌘", "Ctrl+").replaceAll("⌥", "Alt+").replaceAll("⇧", "Shift+");
}

/**
 * Push a query onto the MRU find history (deduplicated, newest first, capped at `maxItems`).
 */
export function pushFindHistory(history: readonly string[], query: string, maxItems = 25): string[] {
  if (!query) return [...history];
  if (history[0] === query) return [...history];
  return [query, ...history.filter((h) => h !== query)].slice(0, maxItems);
}

/**
 * Bucket row-level change and comment annotations into compact vertical bars
 * along the right-edge overview ruler (WebStorm / VS Code style).
 * Consecutive buckets of the same change kind merge into one continuous bar,
 * while comment markers remain distinct so they never disappear behind diffs.
 */
export function computeOverviewMarkers(
  entries: readonly { rowIndex: number; kind: OverviewMarkerKind }[],
  totalRows: number,
  maxBuckets = 160,
): OverviewMarker[] {
  if (entries.length === 0 || totalRows <= 0 || maxBuckets <= 0) return [];
  const denom = Math.max(1, totalRows);
  const changeBuckets = new Map<number, { kind: "addition" | "deletion" | "modified"; rowIndex: number }>();
  const commentBuckets = new Map<number, number>();

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const row = Math.max(0, Math.min(totalRows - 1, e.rowIndex));
    const bucket = Math.min(maxBuckets - 1, Math.floor((row / denom) * maxBuckets));
    if (e.kind === "comment") {
      if (!commentBuckets.has(bucket)) commentBuckets.set(bucket, row);
      continue;
    }
    const existing = changeBuckets.get(bucket);
    if (!existing) {
      changeBuckets.set(bucket, { kind: e.kind, rowIndex: row });
    } else if (existing.kind !== e.kind) {
      existing.kind = "modified";
    }
  }

  const out: OverviewMarker[] = [];
  const sorted = [...changeBuckets.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < sorted.length; ) {
    const [startBucket, first] = sorted[i];
    let endBucket = startBucket;
    let j = i + 1;
    while (j < sorted.length && sorted[j][0] === endBucket + 1 && sorted[j][1].kind === first.kind) {
      endBucket = sorted[j][0];
      j++;
    }
    const topPct = (startBucket / maxBuckets) * 100;
    const heightPct = ((endBucket - startBucket + 1) / maxBuckets) * 100;
    out.push({
      topPct: Math.min(99, Math.max(0, topPct)),
      heightPct: Math.min(100 - topPct, heightPct),
      rowIndex: first.rowIndex,
      kind: first.kind,
    });
    i = j;
  }

  for (const [bucket, rowIndex] of commentBuckets) {
    const topPct = Math.min(99, Math.max(0.5, ((bucket + 0.5) / maxBuckets) * 100));
    out.push({ topPct, heightPct: 0, rowIndex, kind: "comment" });
  }
  return out;
}

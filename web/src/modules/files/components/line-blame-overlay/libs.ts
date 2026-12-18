import type { Blame } from "@/api";
import { absTime, formatTime, type TimeFormat } from "@/lib/time";

import type { BlameLineInfo, BlameOverlayLayout, BlameOverlayLayoutInput } from "./types";

const WHITESPACE_RE = /\s/;

/** Binary search over ordered `[startLine, lineCount, sha]` blame runs (`O(log R)`). */
export function findBlameRange(ranges: Blame["ranges"], line: number): Blame["ranges"][number] | undefined {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const range = ranges[mid];
    const start = range[0];
    if (line < start) {
      hi = mid - 1;
    } else if (line >= start + range[1]) {
      lo = mid + 1;
    } else {
      return range;
    }
  }
  return undefined;
}

/** Resolve inline blame text and interactive commit metadata for a 1-based line number. */
export function resolveBlameLine(blame: Blame, line: number, path: string, format: TimeFormat): BlameLineInfo | null {
  const hit = findBlameRange(blame.ranges, line);
  if (!hit) return null;
  const sha = hit[2];
  const info = blame.commits[sha];
  if (!info) return null;
  if (info.uncommitted) {
    return { text: "尚未提交的改动", commit: null };
  }
  return {
    text: `${info.author}，${formatTime(info.time, format)} · ${info.summary}`,
    commit: {
      sha,
      shortSha: sha.slice(0, 7),
      author: info.author,
      summary: info.summary,
      absTime: absTime(info.time),
      targetPath: info.filename || path,
      prevSha: info.prev_sha ?? null,
      prevFilename: info.prev_filename ?? null,
    },
  };
}

/**
 * Locate the UTF-16 `[start, end]` slice of the last non-whitespace character in `text`,
 * keeping UTF-16 surrogate pairs intact. Returns `null` for empty or whitespace-only text.
 */
export function findLastVisibleCharOffset(text: string): readonly [number, number] | null {
  for (let i = text.length - 1; i >= 0; i--) {
    if (!WHITESPACE_RE.test(text[i])) {
      const code = text.charCodeAt(i);
      const isLowSurrogate = code >= 0xdc00 && code <= 0xdfff;
      const start = isLowSurrogate && i > 0 ? i - 1 : i;
      return [start, i + 1] as const;
    }
  }
  return null;
}

/**
 * Compute host-local coordinates and available width for the detached line-end blame overlay.
 * Returns `null` when the target visual row is clipped out of the visible scroll viewport
 * or when too little horizontal space remains to the right of the code.
 */
export function computeBlameOverlayLayout({
  host,
  viewport,
  line,
  lastChar,
  lineHeight,
  gap,
  rightPadding,
  minWidth,
  minLeftPadding,
}: BlameOverlayLayoutInput): BlameOverlayLayout | null {
  if (lineHeight <= 0 || viewport.width <= 0 || viewport.height <= 0) return null;

  const viewLeft = viewport.left - host.left;
  const viewTop = viewport.top - host.top;
  const viewRight = viewLeft + viewport.width;
  const viewBottom = viewTop + viewport.height;

  const lineTop = line.top - host.top;
  let top = lineTop;
  if (lastChar !== null) {
    const charCenterOffset = lastChar.top + lastChar.height / 2 - line.top;
    const visualRow = Math.max(0, Math.floor(charCenterOffset / lineHeight));
    top = lineTop + visualRow * lineHeight;
  }

  if (top < viewTop - 1 || top + lineHeight > viewBottom + 1) return null;

  const rawLeft = lastChar !== null ? lastChar.right - host.left + gap : line.left + line.paddingLeft - host.left;
  const left = Math.max(rawLeft, viewLeft + minLeftPadding);
  const maxWidth = Math.floor(viewRight - rightPadding - left);
  if (maxWidth < minWidth) return null;

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxWidth,
  };
}

/**
 * Compute Radix `HoverCardContent` `alignOffset` (with `align="start"`) so the card
 * opens centered directly above the pointer's horizontal position along the blame label.
 */
export function computeHoverCardAlignOffset(
  pointerClientX: number,
  labelLeft: number,
  labelWidth: number,
  cardWidth: number,
): number {
  if (labelWidth <= 0 || cardWidth <= 0) return 0;
  const relX = pointerClientX - labelLeft;
  const desired = Math.round(relX - cardWidth / 2);
  const maxOffset = Math.max(0, Math.round(labelWidth - 32));
  return Math.max(0, Math.min(maxOffset, desired));
}

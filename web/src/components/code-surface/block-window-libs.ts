/** Files / diffs up to this many rows render directly in normal flow with zero scroll virtualization. */
export const DIRECT_RENDER_THRESHOLD = 600;
/**
 * Files / diffs using 50-row `content-visibility: auto` chunks (ViewportCode / ViewportDiff)
 * render directly in normal flow up to 600 rows; larger documents switch to the quantized block
 * window / virtualizer so WebKit never holds tens of thousands of off-screen DOM nodes and GPU tiles.
 */
export const CHUNKED_DIRECT_THRESHOLD = 600;
/** Rows per `content-visibility: auto` chunk (`50 * 22px = 1,100px` intrinsic height). */
export const DIRECT_CHUNK_SIZE = 50;
/** Shift the mounted slice only once every 50 rows (~1,100px) so 96%+ of scroll frames do zero React work. */
export const BLOCK_STEP = 50;
/** Keep 80 rows (~1,760px) pre-rendered both above and below the viewport to outpace fast macOS trackpad flings. */
export const BLOCK_OVERSCAN = 80;

/** Build an O(1) prefix-sum table of row top offsets (`out[count]` = total height). */
export function buildPrefixTops(count: number, rowHeight: number, rowHeights: readonly number[]): Float64Array {
  const out = new Float64Array(count + 1);
  let acc = 0;
  for (let i = 0; i < count; i++) {
    out[i] = acc;
    acc += rowHeights[i] ?? rowHeight;
  }
  out[count] = acc;
  return out;
}

/** Binary search the largest row index whose prefix top offset is `<= offset`. */
export function findRowAtOffset(tops: Float64Array, count: number, offset: number): number {
  if (count <= 0 || offset <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Compute the quantized `[start, end]` inclusive mounted row slice for a scroll viewport. */
export function computeBlockRange(
  count: number,
  directThreshold: number,
  scrollTop: number,
  clientHeight: number,
  rowHeight: number,
  tops: Float64Array | null,
  step = BLOCK_STEP,
  overscan = BLOCK_OVERSCAN,
): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: -1 };
  if (count <= directThreshold) return { start: 0, end: count - 1 };

  const safeTop = Math.max(0, scrollTop);
  const safeHeight = clientHeight > 0 ? clientHeight : 900;

  let firstVisible: number;
  let lastVisible: number;
  if (tops) {
    firstVisible = findRowAtOffset(tops, count, safeTop);
    lastVisible = findRowAtOffset(tops, count, safeTop + safeHeight);
  } else {
    firstVisible = Math.floor(safeTop / rowHeight);
    lastVisible = Math.ceil((safeTop + safeHeight) / rowHeight);
  }

  const rawStart = Math.max(0, firstVisible - overscan);
  const start = Math.floor(rawStart / step) * step;
  const rawEnd = Math.min(count - 1, lastVisible + overscan);
  const end = Math.min(count - 1, Math.ceil((rawEnd + 1) / step) * step - 1);
  return { start, end: Math.max(start, end) };
}

/**
 * Compute the target `scrollTop` for aligning an item `[itemTop, itemTop + itemSize]`
 * inside a viewport of `viewHeight`. Returns `null` when `align === "auto"` and the
 * item is already fully visible.
 */
export function computeAlignedScrollTop(
  itemTop: number,
  itemSize: number,
  viewHeight: number,
  curTop: number,
  align: "start" | "center" | "auto" = "center",
): number | null {
  const safeView = viewHeight > 0 ? viewHeight : 600;
  if (align === "auto") {
    if (itemTop >= curTop && itemTop + itemSize <= curTop + safeView) return null;
    return itemTop < curTop ? Math.max(0, itemTop) : Math.max(0, itemTop + itemSize - safeView);
  }
  return align === "center" ? Math.max(0, itemTop - (safeView - itemSize) / 2) : Math.max(0, itemTop);
}

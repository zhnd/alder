/**
 * Targeted eviction helpers for `@pierre/diffs`'s worker-pool AST LRU caches.
 *
 * Every code/diff view tags its cache keys with the worktree and relative path
 * (directly, or wrapped in `JSON.stringify(["diff", oldKey, newKey])` by
 * `diffFiles`). Evicting stale revisions on disk edits, dropping large HASTs
 * once navigated away, and flushing caches on worktree leave or idle prevents
 * multi-megabyte HAST trees from pinning WebKit Malloc arenas.
 */

export interface HighlightCacheMap {
  keys(): Iterator<string>;
  find?(key: string): unknown;
}

export interface EvictableHighlightPool {
  inspectCaches(): {
    fileCache: HighlightCacheMap;
    diffCache: HighlightCacheMap;
  };
  evictFileFromCache(cacheKey: string): boolean;
  evictDiffFromCache(cacheKey: string): boolean;
}

/**
 * Rendered HAST line threshold above which an entry is evicted once no longer
 * the active view (~10 MB+ per 1,000 lines vs ~8 ms to re-highlight in Wasm).
 */
export const LARGE_HIGHLIGHT_LINES = 800;

/** `lru_map`'s iterators do not always carry `[Symbol.iterator]`, so drain via `.next()`. */
function collect<T>(iter: Iterator<T>): T[] {
  const out: T[] = [];
  for (let step = iter.next(); !step.done; step = iter.next()) out.push(step.value);
  return out;
}

/** Match a raw prefix or its JSON-escaped form inside `JSON.stringify(["diff", ...])`. */
function matchesPrefix(key: string, rawPrefix: string, jsonPrefix: string): boolean {
  return key.startsWith(rawPrefix) || key.includes(jsonPrefix);
}

/** Count rendered HAST lines inside a `fileCache` or `diffCache` entry. */
function cachedLineCount(entry: unknown): number {
  const code = (entry as { result?: { code?: unknown } } | undefined)?.result?.code;
  if (Array.isArray(code)) return code.length;
  if (code && typeof code === "object") {
    const diff = code as { deletionLines?: unknown[]; additionLines?: unknown[] };
    return (diff.deletionLines?.length ?? 0) + (diff.additionLines?.length ?? 0);
  }
  return 0;
}

/** Drop every cached file/diff AST matching `prefix` (e.g. a worktree or commit patch). */
export function evictPrefixHighlights(pool: EvictableHighlightPool | null | undefined, prefix: string): number {
  if (!pool || !prefix) return 0;
  const json = JSON.stringify(prefix).slice(0, -1);
  const { fileCache, diffCache } = pool.inspectCaches();
  let removed = 0;
  for (const key of collect(fileCache.keys())) {
    if (matchesPrefix(key, prefix, json) && pool.evictFileFromCache(key)) removed++;
  }
  for (const key of collect(diffCache.keys())) {
    if (matchesPrefix(key, prefix, json) && pool.evictDiffFromCache(key)) removed++;
  }
  return removed;
}

/** Drop every cached file/diff AST belonging to `worktree`. */
export function evictWorktreeHighlights(pool: EvictableHighlightPool | null | undefined, worktree: string): number {
  return evictPrefixHighlights(pool, `${worktree}:`);
}

/** Drop cached file/diff ASTs for specific worktree-relative `paths` (e.g. after disk edits). */
export function evictPathHighlights(
  pool: EvictableHighlightPool | null | undefined,
  worktree: string,
  paths: readonly string[],
): number {
  if (!pool || paths.length === 0) return 0;
  const matchers: Array<[string, string]> = [];
  for (const p of paths) {
    for (const raw of [
      `${worktree}:${p}:`,
      `${worktree}:old:${p}:`,
      `${worktree}:new:${p}:`,
      `${worktree}:fluid-old:${p}:`,
      `${worktree}:fluid-new:${p}:`,
    ]) {
      matchers.push([raw, JSON.stringify(raw).slice(0, -1)]);
    }
  }
  const hit = (key: string) => matchers.some(([raw, json]) => matchesPrefix(key, raw, json));
  const { fileCache, diffCache } = pool.inspectCaches();
  let removed = 0;
  for (const key of collect(fileCache.keys())) {
    if (hit(key) && pool.evictFileFromCache(key)) removed++;
  }
  for (const key of collect(diffCache.keys())) {
    if (hit(key) && pool.evictDiffFromCache(key)) removed++;
  }
  return removed;
}

/**
 * Drop any cached file/diff AST larger than `maxLines` lines, except `keepKey`.
 * Keeps small recent tabs instant while stopping huge files/diffs from pinning
 * tens of megabytes in the LRU after navigating away.
 */
export function evictLargeHighlights(
  pool: EvictableHighlightPool | null | undefined,
  maxLines = LARGE_HIGHLIGHT_LINES,
  keepKey?: string,
): number {
  if (!pool) return 0;
  const { fileCache, diffCache } = pool.inspectCaches();
  let removed = 0;
  if (fileCache.find) {
    for (const key of collect(fileCache.keys())) {
      if (key !== keepKey && cachedLineCount(fileCache.find(key)) > maxLines && pool.evictFileFromCache(key)) {
        removed++;
      }
    }
  }
  if (diffCache.find) {
    for (const key of collect(diffCache.keys())) {
      if (key !== keepKey && cachedLineCount(diffCache.find(key)) > maxLines && pool.evictDiffFromCache(key)) {
        removed++;
      }
    }
  }
  return removed;
}

/** Flush every cached file and diff AST from the worker pool (e.g. when idle or backgrounded). */
export function clearAllHighlights(pool: EvictableHighlightPool | null | undefined): number {
  if (!pool) return 0;
  const { fileCache, diffCache } = pool.inspectCaches();
  let removed = 0;
  for (const key of collect(fileCache.keys())) {
    if (pool.evictFileFromCache(key)) removed++;
  }
  for (const key of collect(diffCache.keys())) {
    if (pool.evictDiffFromCache(key)) removed++;
  }
  return removed;
}

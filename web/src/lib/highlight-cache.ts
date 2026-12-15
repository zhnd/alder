/**
 * Targeted eviction helpers for `@pierre/diffs`'s worker-pool AST LRU caches.
 *
 * Every code/diff view tags its cache keys with the worktree and relative path
 * (directly, or wrapped in `JSON.stringify(["diff", oldKey, newKey])` by
 * `diffFiles`). Evicting stale revisions when files change on disk or when
 * leaving a worktree prevents superseded HAST trees from pinning heap memory.
 */

export interface EvictableHighlightPool {
  inspectCaches(): {
    fileCache: { keys(): Iterator<string> };
    diffCache: { keys(): Iterator<string> };
  };
  evictFileFromCache(cacheKey: string): boolean;
  evictDiffFromCache(cacheKey: string): boolean;
}

/** `lru_map`'s `.keys()` returns a plain `Iterator` without `[Symbol.iterator]`, so drain via `.next()`. */
function collectKeys(iter: Iterator<string>): string[] {
  const out: string[] = [];
  for (let step = iter.next(); !step.done; step = iter.next()) out.push(step.value);
  return out;
}

/** Match a raw prefix or its JSON-escaped form inside `JSON.stringify(["diff", ...])`. */
function matchesPrefix(key: string, rawPrefix: string, jsonPrefix: string): boolean {
  return key.startsWith(rawPrefix) || key.includes(jsonPrefix);
}

/** Drop every cached file/diff AST belonging to `worktree`. */
export function evictWorktreeHighlights(pool: EvictableHighlightPool | null | undefined, worktree: string): number {
  if (!pool) return 0;
  const raw = `${worktree}:`;
  const json = JSON.stringify(raw).slice(0, -1);
  const { fileCache, diffCache } = pool.inspectCaches();
  let removed = 0;
  for (const key of collectKeys(fileCache.keys())) {
    if (matchesPrefix(key, raw, json) && pool.evictFileFromCache(key)) removed++;
  }
  for (const key of collectKeys(diffCache.keys())) {
    if (matchesPrefix(key, raw, json) && pool.evictDiffFromCache(key)) removed++;
  }
  return removed;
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
  for (const key of collectKeys(fileCache.keys())) {
    if (hit(key) && pool.evictFileFromCache(key)) removed++;
  }
  for (const key of collectKeys(diffCache.keys())) {
    if (hit(key) && pool.evictDiffFromCache(key)) removed++;
  }
  return removed;
}

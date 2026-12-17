import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clearAllHighlights,
  type EvictableHighlightPool,
  evictLargeHighlights,
  evictPathHighlights,
  evictPrefixHighlights,
  evictWorktreeHighlights,
} from "./highlight-cache";

function plainIterator<T>(values: Iterable<T>): Iterator<T> {
  const arr = [...values];
  let i = 0;
  return {
    next: () => (i < arr.length ? { value: arr[i++], done: false } : { value: undefined, done: true }),
  };
}

function fakePool(
  files: Array<[string, unknown]>,
  diffs: Array<[string, unknown]>,
): EvictableHighlightPool & { files: Map<string, unknown>; diffs: Map<string, unknown> } {
  const fileMap = new Map(files);
  const diffMap = new Map(diffs);
  return {
    files: fileMap,
    diffs: diffMap,
    inspectCaches: () => ({
      fileCache: {
        keys: () => plainIterator(fileMap.keys()),
        find: (k) => fileMap.get(k),
      },
      diffCache: {
        keys: () => plainIterator(diffMap.keys()),
        find: (k) => diffMap.get(k),
      },
    }),
    evictFileFromCache: (k) => fileMap.delete(k),
    evictDiffFromCache: (k) => diffMap.delete(k),
  };
}

describe("highlight cache eviction", () => {
  it("evicts all file and diff keys for a worktree without touching other worktrees", () => {
    const wtA = "/repo/wt-a";
    const wtB = "/repo/wt-b";
    const pool = fakePool(
      [
        [`${wtA}:src/a.ts:100`, {}],
        [`${wtB}:src/a.ts:100`, {}],
        ["md:ts:12:abc", {}],
      ],
      [
        [JSON.stringify(["diff", `${wtA}:old:src/a.ts:worktree:100:sig`, `${wtA}:new:src/a.ts:worktree:100:sig`]), {}],
        [`${wtA}:fluid-new:src/a.ts:worktree:100:sig`, {}],
        [JSON.stringify(["diff", `${wtB}:old:src/a.ts:worktree:100:sig`, `${wtB}:new:src/a.ts:worktree:100:sig`]), {}],
      ],
    );

    const removed = evictWorktreeHighlights(pool, wtA);
    assert.equal(removed, 3);
    assert.deepEqual([...pool.files.keys()], [`${wtB}:src/a.ts:100`, "md:ts:12:abc"]);
    assert.deepEqual(
      [...pool.diffs.keys()],
      [JSON.stringify(["diff", `${wtB}:old:src/a.ts:worktree:100:sig`, `${wtB}:new:src/a.ts:worktree:100:sig`])],
    );
  });

  it("evicts only matching paths for file/diff/fluid caches", () => {
    const wt = "/repo/wt";
    const pool = fakePool(
      [
        [`${wt}:src/a.ts:1`, {}],
        [`${wt}:src/a.ts:2`, {}],
        [`${wt}:src/b.ts:1`, {}],
      ],
      [
        [JSON.stringify(["diff", `${wt}:old:src/a.ts:worktree:1:s`, `${wt}:new:src/a.ts:worktree:1:s`]), {}],
        [`${wt}:fluid-old:src/a.ts:worktree:1:s`, {}],
        [JSON.stringify(["diff", `${wt}:old:src/b.ts:worktree:1:s`, `${wt}:new:src/b.ts:worktree:1:s`]), {}],
      ],
    );

    const removed = evictPathHighlights(pool, wt, ["src/a.ts"]);
    assert.equal(removed, 4);
    assert.deepEqual([...pool.files.keys()], [`${wt}:src/b.ts:1`]);
    assert.deepEqual(
      [...pool.diffs.keys()],
      [JSON.stringify(["diff", `${wt}:old:src/b.ts:worktree:1:s`, `${wt}:new:src/b.ts:worktree:1:s`])],
    );
  });

  it("evicts commit prefixes and large entries while keeping small or active ones", () => {
    const smallFile = { result: { code: new Array(200) } };
    const bigFile = { result: { code: new Array(1500) } };
    const bigDiff = { result: { code: { deletionLines: new Array(600), additionLines: new Array(600) } } };
    const smallDiff = { result: { code: { deletionLines: new Array(50), additionLines: new Array(60) } } };
    const pool = fakePool(
      [
        ["wt:small.ts:1", smallFile],
        ["wt:big-old.ts:1", bigFile],
        ["wt:big-active.ts:1", bigFile],
      ],
      [
        ["wt:abc123:u3:file1", smallDiff],
        ["wt:diff-big", bigDiff],
        ["wt:diff-small", smallDiff],
      ],
    );

    assert.equal(evictPrefixHighlights(pool, "wt:abc123:"), 1);
    assert.equal(evictLargeHighlights(pool, 800, "wt:big-active.ts:1"), 2);
    assert.deepEqual([...pool.files.keys()], ["wt:small.ts:1", "wt:big-active.ts:1"]);
    assert.deepEqual([...pool.diffs.keys()], ["wt:diff-small"]);

    assert.equal(clearAllHighlights(pool), 3);
    assert.equal(pool.files.size, 0);
    assert.equal(pool.diffs.size, 0);
  });
});

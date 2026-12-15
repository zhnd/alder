import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type EvictableHighlightPool, evictPathHighlights, evictWorktreeHighlights } from "./highlight-cache";

function plainIterator(values: Set<string>): Iterator<string> {
  const arr = [...values];
  let i = 0;
  return {
    next: () => (i < arr.length ? { value: arr[i++], done: false } : { value: undefined, done: true }),
  };
}

function fakePool(
  files: string[],
  diffs: string[],
): EvictableHighlightPool & { files: Set<string>; diffs: Set<string> } {
  const fileSet = new Set(files);
  const diffSet = new Set(diffs);
  return {
    files: fileSet,
    diffs: diffSet,
    inspectCaches: () => ({
      fileCache: { keys: () => plainIterator(fileSet) },
      diffCache: { keys: () => plainIterator(diffSet) },
    }),
    evictFileFromCache: (k) => fileSet.delete(k),
    evictDiffFromCache: (k) => diffSet.delete(k),
  };
}

describe("highlight cache eviction", () => {
  it("evicts all file and diff keys for a worktree without touching other worktrees", () => {
    const wtA = "/repo/wt-a";
    const wtB = "/repo/wt-b";
    const pool = fakePool(
      [`${wtA}:src/a.ts:100`, `${wtB}:src/a.ts:100`, "md:ts:12:abc"],
      [
        JSON.stringify(["diff", `${wtA}:old:src/a.ts:worktree:100:sig`, `${wtA}:new:src/a.ts:worktree:100:sig`]),
        `${wtA}:fluid-new:src/a.ts:worktree:100:sig`,
        JSON.stringify(["diff", `${wtB}:old:src/a.ts:worktree:100:sig`, `${wtB}:new:src/a.ts:worktree:100:sig`]),
      ],
    );

    const removed = evictWorktreeHighlights(pool, wtA);
    assert.equal(removed, 3);
    assert.deepEqual([...pool.files], [`${wtB}:src/a.ts:100`, "md:ts:12:abc"]);
    assert.deepEqual(
      [...pool.diffs],
      [JSON.stringify(["diff", `${wtB}:old:src/a.ts:worktree:100:sig`, `${wtB}:new:src/a.ts:worktree:100:sig`])],
    );
  });

  it("evicts only matching paths for file/diff/fluid caches", () => {
    const wt = "/repo/wt";
    const pool = fakePool(
      [`${wt}:src/a.ts:1`, `${wt}:src/a.ts:2`, `${wt}:src/b.ts:1`],
      [
        JSON.stringify(["diff", `${wt}:old:src/a.ts:worktree:1:s`, `${wt}:new:src/a.ts:worktree:1:s`]),
        `${wt}:fluid-old:src/a.ts:worktree:1:s`,
        JSON.stringify(["diff", `${wt}:old:src/b.ts:worktree:1:s`, `${wt}:new:src/b.ts:worktree:1:s`]),
      ],
    );

    const removed = evictPathHighlights(pool, wt, ["src/a.ts"]);
    assert.equal(removed, 4);
    assert.deepEqual([...pool.files], [`${wt}:src/b.ts:1`]);
    assert.deepEqual(
      [...pool.diffs],
      [JSON.stringify(["diff", `${wt}:old:src/b.ts:worktree:1:s`, `${wt}:new:src/b.ts:worktree:1:s`])],
    );
  });
});

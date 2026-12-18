import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ChangeEntry, ChangeGroup } from "../../types";
import { pickPrefetchNeighbors } from "./libs";

function makeEntry(
  path: string,
  group: ChangeGroup = "changes",
  opts: { staged?: boolean; unstaged?: boolean; generated?: boolean | null } = {},
): ChangeEntry {
  const staged = opts.staged ?? group === "staged";
  const unstaged = opts.unstaged ?? group === "changes";
  return {
    group,
    change: {
      path,
      old_path: null,
      kind: "modified",
      staged: staged ? "modified" : null,
      unstaged: unstaged ? "modified" : null,
      head_oid: "aaa",
      index_oid: "bbb",
      generated: opts.generated ?? null,
      mtime_ms: null,
    },
  };
}

describe("change-review libs — pickPrefetchNeighbors", () => {
  it("returns empty list for 0 or 1 file or out-of-range index", () => {
    const a = makeEntry("src/a.ts");
    assert.deepEqual(pickPrefetchNeighbors({ files: [], index: 0, unfolded: [], staleList: [] }), []);
    assert.deepEqual(pickPrefetchNeighbors({ files: [a], index: 0, unfolded: [], staleList: [] }), []);
    assert.deepEqual(
      pickPrefetchNeighbors({ files: [a, makeEntry("src/b.ts")], index: -1, unfolded: [], staleList: [] }),
      [],
    );
  });

  it("picks next neighbor only for 2 files, and [next, prev] with wrap-around for 3+ files", () => {
    const a = makeEntry("src/a.ts");
    const b = makeEntry("src/b.ts");
    const c = makeEntry("src/c.ts");

    const two = pickPrefetchNeighbors({ files: [a, b], index: 0, unfolded: [], staleList: [] });
    assert.deepEqual(
      two.map((t) => t.entry.change.path),
      ["src/b.ts"],
    );

    const threeAtStart = pickPrefetchNeighbors({ files: [a, b, c], index: 0, unfolded: [], staleList: [] });
    assert.deepEqual(
      threeAtStart.map((t) => t.entry.change.path),
      ["src/b.ts", "src/c.ts"],
    );

    const threeAtEnd = pickPrefetchNeighbors({ files: [a, b, c], index: 2, unfolded: [], staleList: [] });
    assert.deepEqual(
      threeAtEnd.map((t) => t.entry.change.path),
      ["src/a.ts", "src/b.ts"],
    );
  });

  it("skips folded lock/generated files unless explicitly unfolded", () => {
    const a = makeEntry("src/a.ts");
    const lock = makeEntry("pnpm-lock.yaml");
    const gen = makeEntry("src/gen.ts", "changes", { generated: true });

    const skipped = pickPrefetchNeighbors({ files: [a, lock, gen], index: 0, unfolded: [], staleList: [] });
    assert.deepEqual(skipped, []);

    const unfolded = pickPrefetchNeighbors({
      files: [a, lock, gen],
      index: 0,
      unfolded: ["pnpm-lock.yaml"],
      staleList: [],
    });
    assert.deepEqual(
      unfolded.map((t) => t.entry.change.path),
      ["pnpm-lock.yaml"],
    );
  });

  it("skips stale working-tree entries while keeping stale staged entries and resolves part correctly", () => {
    const cur = makeEntry("src/cur.ts");
    // File has both staged and unstaged changes -> partOf returns "staged" / "unstaged"
    const stagedBoth = makeEntry("src/both.ts", "staged", { staged: true, unstaged: true });
    const unstagedBoth = makeEntry("src/both2.ts", "changes", { staged: true, unstaged: true });

    const targets = pickPrefetchNeighbors({
      files: [cur, stagedBoth, unstagedBoth],
      index: 0,
      unfolded: [],
      staleList: ["src/both.ts", "src/both2.ts"],
    });
    // stagedBoth is kept (targetPart === "staged"); unstagedBoth is skipped (stale working tree)
    assert.deepEqual(
      targets.map((t) => ({ path: t.entry.change.path, part: t.part })),
      [{ path: "src/both.ts", part: "staged" }],
    );
  });
});

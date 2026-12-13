import assert from "node:assert/strict";
import test from "node:test";

import { type ByWorktree, migrateByWorktree, patchWorktree, renameFields } from "./worktrees";

test("patchWorktree returns null on no-op and evicts least-recently-used beyond 60 entries", () => {
  type Entry = { count: number };
  const initial: Entry = { count: 0 };

  let map: ByWorktree<Entry> = { "/wt-0": { count: 1, at: 10 } };
  assert.equal(patchWorktree(map, "/wt-0", initial, { count: 1 }), null);

  const updated = patchWorktree(map, "/wt-0", initial, (prev) => ({ count: prev.count + 1 }));
  assert.ok(updated);
  assert.equal(updated["/wt-0"].count, 2);

  // Build 60 entries with ascending timestamps, then add a 61st
  map = {};
  for (let i = 1; i <= 60; i++) {
    map[`/wt-${i}`] = { count: i, at: i };
  }
  const evicted = patchWorktree(map, "/wt-61", initial, { count: 61 });
  assert.ok(evicted);
  assert.equal(Object.keys(evicted).length, 60);
  assert.equal("/wt-1" in evicted, false);
  assert.equal("/wt-61" in evicted, true);
});

test("renameFields and migrateByWorktree handle v1 migration cleanly", () => {
  assert.deepEqual(renameFields({ oldName: 1, keep: 2 }, { oldName: "newName" }), { newName: 1, keep: 2 });
  assert.deepEqual(migrateByWorktree({ byWt: { "/a": {} } }, 1), { byWorktree: { "/a": {} } });
  assert.deepEqual(migrateByWorktree({ byWorktree: { "/a": {} } }, 2), { byWorktree: { "/a": {} } });
});

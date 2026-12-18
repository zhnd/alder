import assert from "node:assert/strict";
import test from "node:test";

import type { GraphRow } from "../../graph";
import { findChildCommitIndex, findParentCommitIndex, resolveComparePair } from "./libs";

const row = (sha: string, parents: string[]): GraphRow => ({
  commit: { sha, parents, author: "a", email: "a@b", time: 0, subject: sha, refs: [] },
  isHead: false,
  input: [],
  output: [],
});

test("resolveComparePair orders older commit as base and newer as target", () => {
  const rows = [row("c3", ["c2"]), row("c2", ["c1"]), row("c1", [])];
  assert.deepEqual(resolveComparePair(rows, "c3", "c1"), { base: "c1", target: "c3" });
  assert.deepEqual(resolveComparePair(rows, "c1", "c3"), { base: "c1", target: "c3" });
  assert.equal(resolveComparePair(rows, "c1", "c1"), null);
  assert.equal(resolveComparePair(rows, "c1", "missing"), null);
});

test("findParentCommitIndex and findChildCommitIndex step cleanly along loaded commit edges", () => {
  const rows = [row("c3", ["c2"]), row("c2", ["c1"]), row("c1", [])];
  assert.equal(findParentCommitIndex(rows, 0), 1);
  assert.equal(findParentCommitIndex(rows, 2), -1);
  assert.equal(findChildCommitIndex(rows, "c1", 2), 1);
  assert.equal(findChildCommitIndex(rows, "c3", 0), -1);
});

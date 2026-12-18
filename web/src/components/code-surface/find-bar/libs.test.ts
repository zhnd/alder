import assert from "node:assert/strict";
import test from "node:test";

import {
  computeOverviewMarkers,
  computeOverviewTicks,
  findInLines,
  pickInitialMatchIndex,
  pushFindHistory,
} from "./libs";

const BASE = { query: "", matchCase: false, wholeWord: false, regex: false };

test("findInLines supports case, wholeWord (including symbols and unicode), regex, and lineRange", () => {
  const lines = ["const $foo = 1;", "const $foobar = 2;", "const 中文词 = $foo;", "const FOO = 3;"];

  // Whole word with leading non-word symbol `$foo` should match `$foo` but not `$foobar`
  const sym = findInLines(lines, { ...BASE, query: "$foo", wholeWord: true });
  assert.equal(sym.matches.length, 2);
  assert.deepEqual(
    sym.matches.map((m) => [m.lineIndex, m.start, m.end]),
    [
      [0, 6, 10],
      [2, 12, 16],
    ],
  );

  // Case sensitive
  const cs = findInLines(lines, { ...BASE, query: "FOO", matchCase: true });
  assert.equal(cs.matches.length, 1);
  assert.equal(cs.matches[0].lineIndex, 3);

  // Line range scoping (Find in Selection)
  const scoped = findInLines(lines, { ...BASE, query: "const" }, { start: 1, end: 2 });
  assert.deepEqual(
    scoped.matches.map((m) => m.lineIndex),
    [1, 2],
  );

  // Invalid regex reports error message
  const bad = findInLines(lines, { ...BASE, query: "[unclosed", regex: true });
  assert.equal(bad.invalidRegex, true);
  assert.ok(bad.regexError && bad.regexError.length > 0);
});

test("pickInitialMatchIndex anchors to current viewport row and wraps cleanly", () => {
  const rows = [5, 20, 42, 100];
  assert.equal(pickInitialMatchIndex(rows, 0), 0);
  assert.equal(pickInitialMatchIndex(rows, 20), 1);
  assert.equal(pickInitialMatchIndex(rows, 21), 2);
  assert.equal(pickInitialMatchIndex(rows, 150), 0);
  assert.equal(pickInitialMatchIndex([], 10), 0);
});

test("computeOverviewTicks buckets dense matches and preserves active marker", () => {
  const rows = Array.from({ length: 500 }, (_, i) => i * 2);
  const ticks = computeOverviewTicks(rows, 250, 1000, 100);
  assert.ok(ticks.length <= 100);
  const active = ticks.filter((t) => t.active);
  assert.equal(active.length, 1);
  assert.equal(active[0].matchIndex, 250);
});

test("pushFindHistory deduplicates MRU and caps size", () => {
  let h: string[] = [];
  h = pushFindHistory(h, "alpha", 3);
  h = pushFindHistory(h, "beta", 3);
  h = pushFindHistory(h, "gamma", 3);
  h = pushFindHistory(h, "alpha", 3);
  assert.deepEqual(h, ["alpha", "gamma", "beta"]);
  h = pushFindHistory(h, "delta", 3);
  assert.deepEqual(h, ["delta", "alpha", "gamma"]);
});

test("computeOverviewMarkers merges contiguous change runs, promotes mixed buckets, and keeps comment dots distinct", () => {
  const markers = computeOverviewMarkers(
    [
      { rowIndex: 10, kind: "addition" },
      { rowIndex: 11, kind: "addition" },
      { rowIndex: 12, kind: "addition" },
      { rowIndex: 50, kind: "deletion" },
      { rowIndex: 50, kind: "addition" },
      { rowIndex: 50, kind: "comment" },
    ],
    100,
    100,
  );
  const adds = markers.filter((m) => m.kind === "addition");
  const mods = markers.filter((m) => m.kind === "modified");
  const comments = markers.filter((m) => m.kind === "comment");
  assert.equal(adds.length, 1);
  assert.equal(adds[0].rowIndex, 10);
  assert.equal(adds[0].heightPct, 3);
  assert.equal(mods.length, 1);
  assert.equal(mods[0].rowIndex, 50);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].rowIndex, 50);
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diffFiles } from "@/lib/diff-options";

import {
  buildMultiRows,
  collectMaxLineByFile,
  computeMultiMinWidth,
  fileStats,
  findInMultiRows,
  findStickyFile,
} from "./libs";

function makeDiff(name: string, oldText: string, newText: string, exact: [number, number, number, number][]) {
  return diffFiles(
    { name, contents: oldText },
    { name, contents: newText },
    { exact, ignoring_whitespace: null },
    { diffIgnoreWhitespace: false, diffContext: 2 },
  );
}

describe("viewport-multi-diff libs", () => {
  const diffA = makeDiff("a.ts", "alpha\nbeta\ngamma\n", "alpha\nBETA\ngamma\ndelta\n", [
    [1, 2, 1, 2],
    [3, 3, 3, 4],
  ]);
  const diffB = makeDiff("b.ts", "one\ntwo\n", "one\nTWO_ALPHA\n", [[1, 2, 1, 2]]);

  it("fileStats sums additions and deletions across hunks", () => {
    assert.deepEqual(fileStats(diffA), { add: 2, del: 1 });
    assert.deepEqual(fileStats(diffB), { add: 1, del: 1 });
  });

  it("buildMultiRows flattens optional commit header, collapsed files, and expanded diff rows", () => {
    const { rows, fileHeaderRow } = buildMultiRows({
      hasHeader: true,
      files: [diffA, diffB],
      collapsedMap: { "a.ts": true },
      defaultCollapsed: false,
      diffStyle: "unified",
      expandedMap: {},
      canHydrate: false,
    });
    assert.equal(rows[0].type, "header");
    assert.equal(fileHeaderRow.get("a.ts"), 1);
    assert.equal(fileHeaderRow.get("b.ts"), 2);
    const hdrA = rows[1];
    assert.equal(hdrA.type, "file-header");
    if (hdrA.type === "file-header") {
      assert.equal(hdrA.collapsed, true);
      assert.deepEqual({ add: hdrA.add, del: hdrA.del }, { add: 2, del: 1 });
    }
    // b.ts is expanded -> followed by diff rows
    assert.ok(rows.length > 3);
    assert.equal(rows[3].type, "diff");
  });

  it("findInMultiRows searches both unified and split rows across multiple files", () => {
    const unified = buildMultiRows({
      hasHeader: false,
      files: [diffA, diffB],
      collapsedMap: {},
      defaultCollapsed: false,
      diffStyle: "unified",
      expandedMap: {},
      canHydrate: false,
    });
    const res = findInMultiRows(unified.rows, [diffA, diffB], {
      query: "alpha",
      matchCase: false,
      wholeWord: false,
      regex: false,
    });
    assert.equal(res.invalidRegex, false);
    assert.equal(res.matches.length, 2); // a.ts context "alpha" + b.ts addition "TWO_ALPHA"
    assert.equal(res.byRowSide.size, 2);

    const split = buildMultiRows({
      hasHeader: false,
      files: [diffA, diffB],
      collapsedMap: {},
      defaultCollapsed: false,
      diffStyle: "split",
      expandedMap: {},
      canHydrate: false,
    });
    const splitRes = findInMultiRows(split.rows, [diffA, diffB], {
      query: "beta",
      matchCase: false,
      wholeWord: false,
      regex: false,
    });
    // Split paired row matches "beta" on deletions side AND "BETA" on additions side
    assert.equal(splitRes.matches.length, 2);
    assert.deepEqual(
      splitRes.matches.map((m) => m.side),
      ["deletions", "additions"],
    );
  });

  it("findStickyFile returns file metadata only when top visible row is a diff row", () => {
    const { rows } = buildMultiRows({
      hasHeader: false,
      files: [diffA, diffB],
      collapsedMap: {},
      defaultCollapsed: false,
      diffStyle: "unified",
      expandedMap: {},
      canHydrate: false,
    });
    // First visible row is a file-header (index 0) -> no sticky bar
    assert.equal(
      findStickyFile(
        [
          { index: 0, end: 36 },
          { index: 1, end: 58 },
        ],
        rows,
        [diffA, diffB],
        0,
        {},
        false,
      ),
      null,
    );
    // Scrolled past header (scrollOffset = 40) -> first visible row is index 1 (diff row of a.ts)
    const sticky = findStickyFile(
      [
        { index: 0, end: 36 },
        { index: 1, end: 58 },
      ],
      rows,
      [diffA, diffB],
      40,
      {},
      false,
    );
    assert.deepEqual(sticky, { name: "a.ts", prevName: undefined, add: 2, del: 1, collapsed: false });
  });

  it("collectMaxLineByFile tracks highest old/new line index per file", () => {
    const { rows } = buildMultiRows({
      hasHeader: false,
      files: [diffA, diffB],
      collapsedMap: {},
      defaultCollapsed: false,
      diffStyle: "split",
      expandedMap: {},
      canHydrate: false,
    });
    const slice = rows.map((_, index) => ({ index }));
    const maxMap = collectMaxLineByFile(rows, slice);
    assert.deepEqual(maxMap.get(0), { oldMax: 2, newMax: 3 });
    assert.deepEqual(maxMap.get(1), { oldMax: 1, newMax: 1 });
  });

  it("computeMultiMinWidth handles wrap, split, and unified widths", () => {
    assert.equal(computeMultiMinWidth(true, "split", 120), "100%");
    assert.equal(computeMultiMinWidth(false, "split", 80), "max(100%, 184ch)");
    assert.equal(computeMultiMinWidth(false, "unified", 80), "max(100%, 98ch)");
  });
});

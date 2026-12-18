import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diffFiles } from "@/lib/diff-options";

import {
  applyHunkExpansion,
  buildDiffOverviewMarkers,
  buildDiffRows,
  buildFluidColumnRows,
  collectMaxDiffLineIndices,
  computeDiffCommentRange,
  computeDiffMaxLineNum,
  computeDiffMinWidth,
  computeNextDiffSelection,
  findInDiffRows,
  findRowForLine,
  indexDiffAnnotations,
  joinDiffLines,
} from "./libs";

function makeLines(count: number, prefix = "line"): string {
  return `${Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join("\n")}\n`;
}

describe("viewport-diff layout model", () => {
  it("joinDiffLines preserves exact line count including blank lines", () => {
    assert.equal(joinDiffLines([]), "");
    assert.equal(joinDiffLines(["\n"]), "\n");
    assert.equal(joinDiffLines(["a\n", "b"]), "a\nb\n");
  });

  it("builds split & unified rows with collapsed gaps and incremental expansion", () => {
    const oldText = makeLines(40);
    const newLines = oldText.split("\n").slice(0, -1);
    newLines[19] = "line 20 MODIFIED";
    const newText = `${newLines.join("\n")}\n`;

    const diff = diffFiles(
      { name: "demo.ts", contents: oldText },
      { name: "demo.ts", contents: newText },
      { exact: [[19, 20, 19, 20]], ignoring_whitespace: null },
      { diffIgnoreWhitespace: false, diffContext: 3 },
    );

    // Split mode: leading gap (lines 1..16), 3 ctx + 1 paired mod + 3 ctx, trailing gap (lines 24..40)
    const splitRows = buildDiffRows(diff, "split", {});
    assert.equal(splitRows[0].type, "separator");
    if (splitRows[0].type === "separator") {
      assert.equal(splitRows[0].remaining, 16);
      assert.equal(splitRows[0].canExpandDown, false);
      assert.equal(splitRows[0].canExpandUp, true);
    }
    const last = splitRows[splitRows.length - 1];
    assert.equal(last.type, "separator");
    if (last.type === "separator") {
      assert.equal(last.remaining, 17);
      assert.equal(last.canExpandDown, true);
      assert.equal(last.canExpandUp, false);
    }
    const pairedRow = splitRows.find((r) => r.type === "split" && r.paired);
    assert.ok(pairedRow && pairedRow.type === "split");
    assert.equal(pairedRow.left?.lineNumber, 20);
    assert.equal(pairedRow.right?.lineNumber, 20);

    // Jumping to a folded line returns its gapIndex
    assert.deepEqual(findRowForLine(splitRows, 5, "additions"), { gapIndex: 0 });
    assert.deepEqual(findRowForLine(splitRows, 35, "additions"), { gapIndex: 1 });

    // Expanding gap 0 upward by 10 reveals lines 7..16, leaving 6 folded
    const exp1 = applyHunkExpansion({}, 0, "up", 10);
    const expandedRows = buildDiffRows(diff, "split", exp1);
    assert.equal(expandedRows[0].type, "separator");
    if (expandedRows[0].type === "separator") assert.equal(expandedRows[0].remaining, 6);
    assert.ok(
      findRowForLine(expandedRows, 7, "additions") &&
        "rowIndex" in (findRowForLine(expandedRows, 7, "additions") ?? {}),
    );

    // Unified mode pairs deletion + addition
    const unifiedRows = buildDiffRows(diff, "unified", {});
    const delRow = unifiedRows.find((r) => r.type === "unified" && r.kind === "deletion");
    const addRow = unifiedRows.find((r) => r.type === "unified" && r.kind === "addition");
    assert.ok(delRow && delRow.type === "unified" && delRow.pairIdx === 19);
    assert.ok(addRow && addRow.type === "unified" && addRow.pairIdx === 19);
  });

  it("buildFluidColumnRows maps visible and folded lines accurately", () => {
    const oldText = makeLines(30);
    const newLines = oldText.split("\n").slice(0, -1);
    newLines[14] = "line 15 changed";
    const newText = `${newLines.join("\n")}\n`;

    const diff = diffFiles(
      { name: "f.ts", contents: oldText },
      { name: "f.ts", contents: newText },
      { exact: [[14, 15, 14, 15]], ignoring_whitespace: null },
      { diffIgnoreWhitespace: false, diffContext: 3 },
    );

    const model = buildFluidColumnRows(
      diff,
      "new",
      [{ kind: "mod", old: { at: 14, count: 1 }, new: { at: 14, count: 1 } }],
      {},
    );
    assert.equal(model.lineToRow[0], -1); // folded in leading gap
    assert.ok(model.lineToRow[14] >= 0); // modified line 15 is visible
    const row15 = model.rows[model.lineToRow[14]];
    assert.equal(row15.type, "line");
    if (row15.type === "line") assert.equal(row15.kind, "modified");
    assert.equal(model.separators.length, 2);
  });

  it("findInDiffRows locates matches in both split and unified diff rows", () => {
    const oldLines = ["alpha", "beta old", "gamma"];
    const newLines = ["alpha", "beta new", "gamma"];
    const diff = diffFiles(
      { name: "s.ts", contents: `${oldLines.join("\n")}\n` },
      { name: "s.ts", contents: `${newLines.join("\n")}\n` },
      { exact: [[1, 2, 1, 2]], ignoring_whitespace: null },
      { diffIgnoreWhitespace: false, diffContext: 3 },
    );

    const splitRows = buildDiffRows(diff, "split", {});
    const splitFind = findInDiffRows(splitRows, oldLines, newLines, {
      query: "beta",
      matchCase: false,
      wholeWord: false,
      regex: false,
    });
    assert.equal(splitFind.invalidRegex, false);
    assert.equal(splitFind.matches.length, 2);
    assert.deepEqual(
      splitFind.matches.map((m) => m.side),
      ["deletions", "additions"],
    );
    assert.equal(splitFind.byRowSide.size, 2);

    const unifiedRows = buildDiffRows(diff, "unified", {});
    const unifiedFind = findInDiffRows(unifiedRows, oldLines, newLines, {
      query: "beta",
      matchCase: false,
      wholeWord: false,
      regex: false,
    });
    assert.equal(unifiedFind.matches.length, 2);
    assert.deepEqual(
      unifiedFind.matches.map((m) => m.side),
      ["deletions", "additions"],
    );
  });

  it("indexDiffAnnotations separates deletions and additions with unique keys", () => {
    const empty = indexDiffAnnotations(undefined);
    assert.equal(empty.delAnnotations.size, 0);
    assert.equal(empty.addAnnotations.size, 0);

    const { delAnnotations, addAnnotations } = indexDiffAnnotations([
      { side: "deletions", lineNumber: 4 },
      { side: "additions", lineNumber: 7 },
      { side: "additions", lineNumber: 7 },
    ]);
    assert.equal(delAnnotations.get(4)?.length, 1);
    assert.equal(addAnnotations.get(7)?.length, 2);
    assert.notEqual(addAnnotations.get(7)?.[0].key, addAnnotations.get(7)?.[1].key);
  });

  it("collectMaxDiffLineIndices and computeDiffMaxLineNum compute accurate bounds", () => {
    const oldText = makeLines(10);
    const newText = makeLines(12);
    const diff = diffFiles(
      { name: "m.ts", contents: oldText },
      { name: "m.ts", contents: newText },
      { exact: [[10, 10, 10, 12]], ignoring_whitespace: null },
      { diffIgnoreWhitespace: false, diffContext: 2 },
    );
    assert.ok(computeDiffMaxLineNum(diff) >= 12);

    const splitRows = buildDiffRows(diff, "split", {});
    const splitMax = collectMaxDiffLineIndices(
      splitRows,
      splitRows.map((_, index) => ({ index })),
    );
    assert.equal(splitMax.maxOldIdx, 9);
    assert.equal(splitMax.maxNewIdx, 11);

    const unifiedRows = buildDiffRows(diff, "unified", {});
    const unifiedMax = collectMaxDiffLineIndices(
      unifiedRows,
      unifiedRows.map((_, index) => ({ index })),
    );
    assert.equal(unifiedMax.maxOldIdx, 9);
    assert.equal(unifiedMax.maxNewIdx, 11);
  });

  it("computeDiffMinWidth, computeNextDiffSelection, and computeDiffCommentRange handle all edge cases", () => {
    assert.equal(computeDiffMinWidth(true, "split", 100, 4), "100%");
    assert.equal(computeDiffMinWidth(false, "split", 80, 4), "max(100%, 184ch)");
    assert.equal(computeDiffMinWidth(false, "unified", 80, 4), "max(100%, 100ch)");

    // Selection: plain, shift same side (forward & backward), shift opposite side
    assert.deepEqual(computeNextDiffSelection(10, "additions", false, { lineNumber: 5, side: "additions" }), {
      start: 10,
      end: 10,
      side: "additions",
      endSide: "additions",
    });
    assert.deepEqual(computeNextDiffSelection(10, "additions", true, { lineNumber: 5, side: "additions" }), {
      start: 5,
      end: 10,
      side: "additions",
      endSide: "additions",
    });
    assert.deepEqual(computeNextDiffSelection(3, "deletions", true, { lineNumber: 8, side: "deletions" }), {
      start: 3,
      end: 8,
      side: "deletions",
      endSide: "deletions",
    });
    assert.deepEqual(computeNextDiffSelection(10, "additions", true, { lineNumber: 5, side: "deletions" }), {
      start: 10,
      end: 10,
      side: "additions",
      endSide: "additions",
    });

    // Comment range: inside same-side selection vs outside or opposite side
    assert.deepEqual(computeDiffCommentRange(7, "additions", { start: 5, end: 10, side: "additions" }), {
      start: 5,
      end: 10,
      side: "additions",
      endSide: "additions",
    });
    assert.deepEqual(computeDiffCommentRange(7, "deletions", { start: 5, end: 10, side: "additions" }), {
      start: 7,
      end: 7,
      side: "deletions",
      endSide: "deletions",
    });
    assert.deepEqual(computeDiffCommentRange(12, "additions", { start: 5, end: 10, side: "additions" }), {
      start: 12,
      end: 12,
      side: "additions",
      endSide: "additions",
    });
  });

  it("buildDiffOverviewMarkers emits modified/addition/deletion and comment markers", () => {
    const oldText = "a\nb\nc\nd\n";
    const newText = "a\nB\nc\nd\ne\n";
    const diff = diffFiles(
      { name: "f.ts", contents: oldText },
      { name: "f.ts", contents: newText },
      {
        exact: [
          [1, 2, 1, 2],
          [4, 4, 4, 5],
        ],
        ignoring_whitespace: null,
      },
      { diffIgnoreWhitespace: false, diffContext: 3 },
    );
    const rows = buildDiffRows(diff, "split", {});
    const { delAnnotations, addAnnotations } = indexDiffAnnotations([
      { side: "additions", lineNumber: 2, metadata: undefined },
    ]);
    const markers = buildDiffOverviewMarkers(rows, delAnnotations, addAnnotations);
    assert.ok(markers.some((m) => m.kind === "modified"));
    assert.ok(markers.some((m) => m.kind === "addition"));
    assert.ok(markers.some((m) => m.kind === "comment"));
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FluidDisplayRow } from "../viewport-diff/types";
import { buildFluidRuler, collectMaxFluidLineIndex, computeNextFluidSelection, indexFluidAnnotations } from "./libs";

describe("viewport-fluid-column libs", () => {
  it("indexFluidAnnotations groups annotations by 1-based lineNumber with unique keys", () => {
    assert.equal(indexFluidAnnotations(undefined).size, 0);
    const map = indexFluidAnnotations([
      { side: "additions", lineNumber: 5 },
      { side: "additions", lineNumber: 5 },
      { side: "additions", lineNumber: 12 },
    ]);
    assert.equal(map.size, 2);
    const at5 = map.get(5);
    assert.equal(at5?.length, 2);
    assert.notEqual(at5?.[0].key, at5?.[1].key);
    assert.equal(map.get(12)?.[0].annotation.lineNumber, 12);
  });

  it("collectMaxFluidLineIndex skips separators and returns highest 0-based lineIndex", () => {
    const rows: FluidDisplayRow[] = [
      {
        type: "separator",
        key: "sep-0",
        gapIndex: 0,
        remaining: 10,
        canExpandDown: false,
        canExpandUp: true,
        expandable: true,
        oldRange: [1, 10],
        newRange: [1, 10],
      },
      { type: "line", key: "l-10", lineNumber: 11, lineIndex: 10, kind: "context" },
      { type: "line", key: "l-15", lineNumber: 16, lineIndex: 15, kind: "modified" },
    ];
    assert.equal(collectMaxFluidLineIndex(rows, []), -1);
    assert.equal(collectMaxFluidLineIndex(rows, [{ index: 0 }]), -1);
    assert.equal(collectMaxFluidLineIndex(rows, [{ index: 0 }, { index: 1 }, { index: 2 }]), 15);
  });

  it("computeNextFluidSelection supports plain clicks and shift-extended ranges", () => {
    assert.deepEqual(computeNextFluidSelection(8, "additions", false, 3), {
      start: 8,
      end: 8,
      side: "additions",
      endSide: "additions",
    });
    assert.deepEqual(computeNextFluidSelection(8, "deletions", true, 3), {
      start: 3,
      end: 8,
      side: "deletions",
      endSide: "deletions",
    });
    assert.deepEqual(computeNextFluidSelection(2, "additions", true, 7), {
      start: 2,
      end: 7,
      side: "additions",
      endSide: "additions",
    });
    assert.deepEqual(computeNextFluidSelection(8, "additions", true, null), {
      start: 8,
      end: 8,
      side: "additions",
      endSide: "additions",
    });
  });

  it("buildFluidRuler handles empty files, fixedTops, separator interpolation, domStarts, and virtualCache", () => {
    // 1. Empty file
    const emptyRuler = buildFluidRuler({
      totalLines: 0,
      rows: [],
      lineToRow: new Int32Array(0),
      separators: [],
      lineHeight: 22,
      padTop: 8,
      separatorHeight: 28,
      fixedTops: null,
      domStarts: null,
      domSizes: null,
      virtualCache: null,
    });
    assert.ok(emptyRuler);
    assert.equal(emptyRuler.lines, 0);
    assert.equal(emptyRuler.lineTop(0), 0);
    assert.deepEqual(Array.from(emptyRuler.lineTops([0, 1])), [0, 0]);

    // 2. Unmeasured virtualized column returns null
    const rows: FluidDisplayRow[] = [
      {
        type: "separator",
        key: "sep-0",
        gapIndex: 0,
        remaining: 4,
        canExpandDown: false,
        canExpandUp: true,
        expandable: true,
        oldRange: [1, 4],
        newRange: [1, 4],
      },
      { type: "line", key: "l-4", lineNumber: 5, lineIndex: 4, kind: "context" },
      { type: "line", key: "l-5", lineNumber: 6, lineIndex: 5, kind: "modified" },
    ];
    const lineToRow = new Int32Array([-1, -1, -1, -1, 1, 2]);
    const separators = [{ rowIndex: 0, fromIdx: 0, toIdx: 3 }];

    assert.equal(
      buildFluidRuler({
        totalLines: 6,
        rows,
        lineToRow,
        separators,
        lineHeight: 22,
        padTop: 8,
        separatorHeight: 28,
        fixedTops: null,
        domStarts: null,
        domSizes: null,
        virtualCache: [],
      }),
      null,
    );

    // 3. Deterministic fixedTops (sep = 28px, lines = 22px each, padTop = 8px)
    const fixedTops = new Float64Array([0, 28, 50, 72]);
    const fixedRuler = buildFluidRuler({
      totalLines: 6,
      rows,
      lineToRow,
      separators,
      lineHeight: 22,
      padTop: 8,
      separatorHeight: 28,
      fixedTops,
      domStarts: null,
      domSizes: null,
      virtualCache: null,
    });
    assert.ok(fixedRuler);
    // Line 0..3 live inside 28px separator (7px per folded line), starting at padTop = 8
    assert.equal(fixedRuler.lineTop(0), 8);
    assert.equal(fixedRuler.lineTop(2), 8 + 14);
    assert.equal(fixedRuler.lineTop(4), 8 + 28);
    assert.equal(fixedRuler.lineTop(4.5), 8 + 28 + 11);
    assert.equal(fixedRuler.lineTop(6), 8 + 72); // endOfFile
    assert.equal(fixedRuler.lineTop(7), 8 + 72 + 22); // past EOF extrapolation
    assert.deepEqual(Array.from(fixedRuler.lineTops([0, 4, 6])), [8, 36, 80]);

    // 4. DOM-measured wrapped heights (row 1 wrapped to 44px)
    const domStarts = new Float64Array([8, 36, 80]);
    const domSizes = new Float64Array([28, 44, 22]);
    const domRuler = buildFluidRuler({
      totalLines: 6,
      rows,
      lineToRow,
      separators,
      lineHeight: 22,
      padTop: 8,
      separatorHeight: 28,
      fixedTops: null,
      domStarts,
      domSizes,
      virtualCache: null,
    });
    assert.ok(domRuler);
    assert.equal(domRuler.lineTop(4), 36);
    assert.equal(domRuler.lineTop(4.5), 36 + 22); // midpoint of 44px wrapped line
    assert.equal(domRuler.lineTop(5), 80);
    assert.equal(domRuler.lineTop(6), 102);

    // 5. Virtualizer cache fallback
    const virtRuler = buildFluidRuler({
      totalLines: 6,
      rows,
      lineToRow,
      separators,
      lineHeight: 22,
      padTop: 10,
      separatorHeight: 28,
      fixedTops: null,
      domStarts: null,
      domSizes: null,
      virtualCache: [
        { start: 0, size: 28 },
        { start: 28, size: 44 },
        { start: 72, size: 22 },
      ],
    });
    assert.ok(virtRuler);
    assert.equal(virtRuler.lineTop(4), 38);
    assert.equal(virtRuler.lineTop(5), 82);
    assert.equal(virtRuler.lineTop(6), 104);
  });
});

import assert from "node:assert/strict";
import test from "node:test";

import { alignment, type Block, type Ruler } from "../../fluid";
import { columnTops, type Frame, newFileRange, pixelTable, refreshTable, topFor, topFromColumn } from "./libs";

function mockRuler(heights: number[]): Ruler {
  const tops = new Float64Array(heights.length + 1);
  for (let i = 0; i < heights.length; i++) tops[i + 1] = tops[i] + heights[i];
  const lineTop = (pos: number): number => {
    if (pos <= 0) return 0;
    if (pos >= heights.length) return tops[heights.length] + (pos - heights.length) * 20;
    const i = Math.floor(pos);
    return tops[i] + (pos - i) * heights[i];
  };
  return {
    lines: heights.length,
    lineTop,
    lineTops: (positions) => {
      const out = new Float64Array(positions.length);
      for (let k = 0; k < positions.length; k++) out[k] = lineTop(positions[k]);
      return out;
    },
  };
}

test("pixelTable uses the taller column for each segment", () => {
  const blocks: Block[] = [{ kind: "mod", old: { at: 2, count: 1 }, new: { at: 2, count: 3 } }];
  // old: 5 lines (20px each = 100px); new: 7 lines (line 3 wrapped to 60px -> 180px total)
  const segs = alignment(blocks, 5, 7);
  const rulers = {
    old: mockRuler([20, 20, 20, 20, 20]),
    new: mockRuler([20, 20, 60, 20, 20, 20, 20]),
  };
  const table = pixelTable(segs, rulers);
  // Segment 0: 2 unchanged lines => 40px
  // Segment 1: old 20px, new 60+20+20 = 100px => aligned adds 100px (140px)
  // Segment 2: 2 unchanged lines => 40px (180px)
  assert.deepEqual([...table.a], [0, 40, 140, 180]);
  assert.deepEqual([...table.old], [0, 40, 60, 100]);
  assert.deepEqual([...table.new], [0, 40, 140, 180]);
});

test("refreshTable remeasures inside window and shifts boundaries below by delta", () => {
  const blocks: Block[] = [
    { kind: "mod", old: { at: 1, count: 1 }, new: { at: 1, count: 1 } },
    { kind: "mod", old: { at: 3, count: 1 }, new: { at: 3, count: 1 } },
  ];
  const segs = alignment(blocks, 5, 5);
  const initialRulers = {
    old: mockRuler([20, 20, 20, 20, 20]),
    new: mockRuler([20, 20, 20, 20, 20]),
  };
  const prev = pixelTable(segs, initialRulers);

  // Line index 1 on new column expanded from 20px to 50px (+30px); window covers [15, 45]
  const updatedRulers = {
    old: initialRulers.old,
    new: mockRuler([20, 50, 20, 20, 20]),
  };
  const next = refreshTable(prev, segs, updatedRulers, { old: [15, 45], new: [15, 45] });
  assert.deepEqual([...next.new], [0, 20, 70, 90, 110, 130]);
  assert.deepEqual([...next.a], [0, 20, 70, 90, 110, 130]);
});

test("columnTops and topFromColumn round-trip across start, middle, and end", () => {
  const blocks: Block[] = [{ kind: "mod", old: { at: 2, count: 1 }, new: { at: 2, count: 4 } }];
  const segs = alignment(blocks, 6, 9);
  const table = pixelTable(segs, {
    old: mockRuler(Array(6).fill(20)),
    new: mockRuler(Array(9).fill(20)),
  });
  const frame: Frame = { height: 60, bottom: 20, table };

  const start = columnTops(0, frame);
  assert.equal(start.old, 0);
  assert.equal(start.new, 0);

  const maxTop = table.a[table.a.length - 1] + frame.bottom - frame.height;
  const end = columnTops(maxTop, frame);
  // Both columns reach their own bottom at maxTop
  assert.equal(Math.round(end.old), 6 * 20 + frame.bottom - frame.height);
  assert.equal(Math.round(end.new), 9 * 20 + frame.bottom - frame.height);

  for (const t of [0, 35, 80, maxTop]) {
    const pos = columnTops(t, frame);
    const inv = topFromColumn("new", pos.new, frame);
    assert.ok(Math.abs(inv - t) <= 1, `expected ${inv} ~= ${t}`);
  }
  assert.ok(topFor(4, frame) > 0);
});

test("newFileRange maps deletions-side kept indices back to new-file line numbers", () => {
  const kept = new Uint32Array([1, 2, 6, 7, 10]);
  const mapped = newFileRange({ start: 2, end: 4, side: "deletions", endSide: "deletions" }, kept);
  assert.deepEqual(mapped, { start: 2, end: 7, side: "additions", endSide: "additions" });

  const mixed = newFileRange({ start: 3, end: 8, side: "deletions", endSide: "additions" }, kept);
  assert.deepEqual(mixed, { start: 6, end: 8, side: "additions", endSide: "additions" });
});

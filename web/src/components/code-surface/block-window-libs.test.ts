import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BLOCK_OVERSCAN,
  BLOCK_STEP,
  buildPrefixTops,
  computeAlignedScrollTop,
  computeBlockRange,
  findRowAtOffset,
} from "./block-window-libs";

describe("block-window-libs", () => {
  it("buildPrefixTops computes cumulative offsets with fallback rowHeight", () => {
    const tops = buildPrefixTops(4, 22, [28, 22, 22]);
    assert.deepEqual(Array.from(tops), [0, 28, 50, 72, 94]);

    const empty = buildPrefixTops(0, 22, []);
    assert.deepEqual(Array.from(empty), [0]);
  });

  it("findRowAtOffset binary searches row boundaries accurately", () => {
    const tops = buildPrefixTops(4, 22, [28, 22, 28, 22]); // [0, 28, 50, 78, 100]
    assert.equal(findRowAtOffset(tops, 0, 50), 0);
    assert.equal(findRowAtOffset(tops, 4, -10), 0);
    assert.equal(findRowAtOffset(tops, 4, 0), 0);
    assert.equal(findRowAtOffset(tops, 4, 27.9), 0);
    assert.equal(findRowAtOffset(tops, 4, 28), 1);
    assert.equal(findRowAtOffset(tops, 4, 49.9), 1);
    assert.equal(findRowAtOffset(tops, 4, 50), 2);
    assert.equal(findRowAtOffset(tops, 4, 78), 3);
    assert.equal(findRowAtOffset(tops, 4, 500), 3);
  });

  it("computeBlockRange handles empty, direct threshold, and quantized uniform/variable slicing", () => {
    assert.deepEqual(computeBlockRange(0, 2000, 0, 800, 22, null), { start: 0, end: -1 });
    assert.deepEqual(computeBlockRange(1500, 2000, 5000, 800, 22, null), { start: 0, end: 1499 });

    // Uniform height, quantized by BLOCK_STEP with BLOCK_OVERSCAN
    const r1 = computeBlockRange(10_000, 0, 0, 660, 22, null, BLOCK_STEP, BLOCK_OVERSCAN);
    assert.equal(r1.start, 0);
    assert.equal((r1.end + 1) % BLOCK_STEP, 0);
    assert.ok(r1.end >= 30 + BLOCK_OVERSCAN - 1);

    // Small scroll inside same quantized bucket keeps exact same [start, end]
    const rMid1 = computeBlockRange(10_000, 0, 22 * 500, 660, 22, null, 50, 100);
    const rMid2 = computeBlockRange(10_000, 0, 22 * 510, 660, 22, null, 50, 100);
    assert.deepEqual(rMid1, rMid2);

    // Clamped cleanly at the tail of the list
    const rEnd = computeBlockRange(500, 0, 22 * 490, 660, 22, null, 50, 100);
    assert.equal(rEnd.end, 499);
    assert.equal(rEnd.start % 50, 0);

    // Variable heights via prefix sums
    const heights = Array.from({ length: 600 }, (_, i) => (i % 10 === 0 ? 28 : 22));
    const tops = buildPrefixTops(600, 22, heights);
    const rVar = computeBlockRange(600, 0, tops[300], 440, 22, tops, 50, 50);
    assert.ok(rVar.start <= 250);
    assert.ok(rVar.end >= 360);
    assert.equal(rVar.start % 50, 0);
  });

  it("computeAlignedScrollTop aligns start, center, and auto modes", () => {
    assert.equal(computeAlignedScrollTop(500, 22, 600, 0, "start"), 500);
    assert.equal(computeAlignedScrollTop(-20, 22, 600, 0, "start"), 0);
    assert.equal(computeAlignedScrollTop(500, 22, 600, 0, "center"), 211);
    assert.equal(computeAlignedScrollTop(100, 22, 600, 0, "center"), 0);

    // "auto": already inside viewport -> null (no scroll jump)
    assert.equal(computeAlignedScrollTop(200, 22, 600, 100, "auto"), null);
    // Above viewport -> aligns to itemTop
    assert.equal(computeAlignedScrollTop(80, 22, 600, 100, "auto"), 80);
    // Below viewport -> aligns bottom of item to bottom of viewport
    assert.equal(computeAlignedScrollTop(750, 22, 600, 100, "auto"), 172);
    // Fallback viewHeight when container has not been measured yet (0)
    assert.equal(computeAlignedScrollTop(750, 22, 0, 100, "auto"), 172);
  });
});

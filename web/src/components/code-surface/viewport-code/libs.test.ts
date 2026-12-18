import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCodeOverviewMarkers,
  computeCodeCommentRange,
  computeCodeMetrics,
  computeGutterWidth,
  computeNextCodeSelection,
} from "./libs";

describe("viewport-code libs", () => {
  it("computeGutterWidth returns exact pixel-aligned gutter width with and without utility button", () => {
    assert.equal(computeGutterWidth(3, true), "calc(3ch + 40px)");
    assert.equal(computeGutterWidth(4, false), "calc(4ch + 20px)");
  });

  it("computeCodeMetrics enforces min 3 gutter digits and wraps cleanly", () => {
    assert.deepEqual(computeCodeMetrics(0, 80, false), { digits: 3, contentMinWidth: "max(100%, 93ch)" });
    assert.deepEqual(computeCodeMetrics(999, 80, false), { digits: 3, contentMinWidth: "max(100%, 93ch)" });
    assert.deepEqual(computeCodeMetrics(12_345, 100, false), { digits: 5, contentMinWidth: "max(100%, 115ch)" });
    assert.deepEqual(computeCodeMetrics(12_345, 100, true), { digits: 5, contentMinWidth: "100%" });
  });

  it("computeNextCodeSelection handles plain click, shift forward, shift backward, and missing anchor", () => {
    assert.deepEqual(computeNextCodeSelection(10, false, 5), { start: 10, end: 10 });
    assert.deepEqual(computeNextCodeSelection(15, true, 10), { start: 10, end: 15 });
    assert.deepEqual(computeNextCodeSelection(4, true, 10), { start: 4, end: 10 });
    assert.deepEqual(computeNextCodeSelection(10, true, null), { start: 10, end: 10 });
  });

  it("computeCodeCommentRange reuses active selection only when clicked line falls inside it", () => {
    assert.deepEqual(computeCodeCommentRange(12, null), { start: 12, end: 12 });
    assert.deepEqual(computeCodeCommentRange(12, { start: 10, end: 15 }), { start: 10, end: 15 });
    // Handles inverted selection range safely
    assert.deepEqual(computeCodeCommentRange(12, { start: 15, end: 10 }), { start: 10, end: 15 });
    assert.deepEqual(computeCodeCommentRange(20, { start: 10, end: 15 }), { start: 20, end: 20 });
  });

  it("buildCodeOverviewMarkers maps gutter changes and comments to 0-based overview rows", () => {
    const markers = buildCodeOverviewMarkers(
      new Map([
        [5, "add"],
        [20, "mod"],
        [40, "del-below"],
      ]),
      new Set([12]),
      100,
    );
    assert.deepEqual(
      markers.map((m) => [m.kind, m.rowIndex]),
      [
        ["addition", 4],
        ["modified", 19],
        ["deletion", 39],
        ["comment", 11],
      ],
    );
  });
});

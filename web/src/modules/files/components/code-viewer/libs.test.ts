import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildEditSurfaceCss,
  computeAlignedEditScrollTop,
  findBlockAtLine,
  gutterDiffMap,
  gutterDiffStops,
} from "./libs";

describe("code-viewer libs", () => {
  it("buildEditSurfaceCss matches ViewportCode top/bottom padding, gutter width, and line insets", () => {
    const css = buildEditSurfaceCss("/* base */", 1200, true, "/* gutter */");
    assert.ok(css.includes("min-width: calc(4ch + 40px);"));
    assert.ok(css.includes("padding-top: 8px;"));
    assert.ok(css.includes("padding-left: 8px;"));
    assert.ok(css.includes("padding-right: 20px;"));
    assert.ok(css.includes("/* gutter */"));

    const readOnlyCss = buildEditSurfaceCss("/* base */", 50, false, "");
    assert.ok(readOnlyCss.includes("min-width: calc(3ch + 20px);"));
  });

  it("computeAlignedEditScrollTop keeps clicked line locked to the same pixel offset", () => {
    // At top of file: stay pinned at scrollTop = 0
    assert.equal(computeAlignedEditScrollTop(0, 0, 10, 8), 0);
    // Scrolled down with 14px layout drift between ViewportCode and EditableCodeView -> corrects scrollTop by +14
    assert.equal(computeAlignedEditScrollTop(600, 600, 154, 140), 614);
    // Negative delta shifts upward without going below 0
    assert.equal(computeAlignedEditScrollTop(600, 600, 120, 140), 580);
    assert.equal(computeAlignedEditScrollTop(10, 10, 100, 140), 0);
    // Missing measurement falls back to savedScrollTop
    assert.equal(computeAlignedEditScrollTop(0, 420, null, 140), 420);
    assert.equal(computeAlignedEditScrollTop(0, 420, 140, null), 420);
  });

  it("gutterDiffMap and gutterDiffStops classify additions, modifications, and deletions", () => {
    const blocks: [number, number, number, number][] = [
      [0, 0, 0, 2],
      [3, 4, 5, 6],
      [8, 10, 10, 10],
    ];
    const map = gutterDiffMap(blocks);
    assert.equal(map.get(1), "add");
    assert.equal(map.get(2), "add");
    assert.equal(map.get(6), "mod");
    assert.equal(map.get(10), "del-below");
    assert.deepEqual(gutterDiffStops(blocks), [1, 6, 10]);
    assert.equal(findBlockAtLine(blocks, 1), 0);
    assert.equal(findBlockAtLine(blocks, 2), 0);
    assert.equal(findBlockAtLine(blocks, 6), 1);
    assert.equal(findBlockAtLine(blocks, 10), 2);
    assert.equal(findBlockAtLine(blocks, 4), -1);
  });
});

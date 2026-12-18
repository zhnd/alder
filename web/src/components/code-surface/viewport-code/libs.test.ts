import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCodeOverviewMarkers,
  computeCodeCommentRange,
  computeCodeMetrics,
  computeGutterWidth,
  computeNextCodeSelection,
  type DomNodeLike,
  domBoundaryToCharOffset,
  isPointPastLineTextEnd,
} from "./libs";

function textNode(data: string): DomNodeLike {
  return { nodeType: 3, data, textContent: data, childNodes: [] };
}

function elemNode(children: DomNodeLike[]): DomNodeLike {
  const textContent = children.map((c) => c.textContent ?? c.data ?? "").join("");
  return { nodeType: 1, textContent, childNodes: children };
}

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

  it("domBoundaryToCharOffset maps text, span, element, empty, CJK, tab, and emoji boundaries to UTF-16 offsets", () => {
    const indent = textNode("  ");
    const kwText = textNode("const");
    const kwSpan = elemNode([kwText]);
    const gap = textNode(" ");
    const idText = textNode("名称😀");
    const idSpan = elemNode([idText]);
    const tail = textNode("\t= 1;");
    const lineEl = elemNode([indent, kwSpan, gap, idSpan, tail]);

    // Full line: "  const 名称😀\t= 1;" -> lengths: 2 + 5 + 1 + 4 + 5 = 17
    assert.equal(domBoundaryToCharOffset(lineEl, indent, 0), 0);
    assert.equal(domBoundaryToCharOffset(lineEl, indent, 2), 2);
    assert.equal(domBoundaryToCharOffset(lineEl, kwText, 3), 5);
    assert.equal(domBoundaryToCharOffset(lineEl, gap, 1), 8);
    // "名称" is 2 UTF-16 code units, "😀" is 2 UTF-16 code units
    assert.equal(domBoundaryToCharOffset(lineEl, idText, 2), 10);
    assert.equal(domBoundaryToCharOffset(lineEl, idText, 4), 12);
    assert.equal(domBoundaryToCharOffset(lineEl, tail, 1), 13);
    assert.equal(domBoundaryToCharOffset(lineEl, tail, 5), 17);
    // Clamps out-of-range text offsets
    assert.equal(domBoundaryToCharOffset(lineEl, tail, 99), 17);
    // Element boundaries
    assert.equal(domBoundaryToCharOffset(lineEl, lineEl, 0), 0);
    assert.equal(domBoundaryToCharOffset(lineEl, lineEl, 3), 8);
    assert.equal(domBoundaryToCharOffset(lineEl, lineEl, 5), 17);
    assert.equal(domBoundaryToCharOffset(lineEl, idSpan, 0), 8);
    assert.equal(domBoundaryToCharOffset(lineEl, idSpan, 1), 12);
    // Empty line with <br>
    const br = elemNode([]);
    const emptyLine = elemNode([br]);
    assert.equal(domBoundaryToCharOffset(emptyLine, br, 0), 0);
    assert.equal(domBoundaryToCharOffset(emptyLine, emptyLine, 1), 0);
    // Unrelated node outside root
    assert.equal(domBoundaryToCharOffset(lineEl, textNode("outside"), 0), null);
  });

  it("isPointPastLineTextEnd detects clicks in trailing empty space on unwrapped and wrapped lines", () => {
    const unwrapped = [
      { top: 10, bottom: 30, left: 60, right: 100, width: 40, height: 20 },
      { top: 10, bottom: 30, left: 100, right: 160, width: 60, height: 20 },
    ];
    // Left padding / inside text -> false
    assert.equal(isPointPastLineTextEnd(unwrapped, 55, 20), false);
    assert.equal(isPointPastLineTextEnd(unwrapped, 120, 20), false);
    // Past rightmost fragment -> true
    assert.equal(isPointPastLineTextEnd(unwrapped, 200, 20), true);

    const wrapped = [
      { top: 10, bottom: 30, left: 60, right: 300, width: 240, height: 20 },
      { top: 30, bottom: 50, left: 60, right: 140, width: 80, height: 20 },
    ];
    // Click past row 1 (above last visual row) does not jump to logical end
    assert.equal(isPointPastLineTextEnd(wrapped, 350, 20), false);
    // Click inside last visual row -> false
    assert.equal(isPointPastLineTextEnd(wrapped, 100, 40), false);
    // Click past last visual row -> true
    assert.equal(isPointPastLineTextEnd(wrapped, 200, 40), true);

    assert.equal(isPointPastLineTextEnd([], 200, 20), false);
  });
});

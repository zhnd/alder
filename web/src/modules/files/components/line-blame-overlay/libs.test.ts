import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Blame } from "@/api";

import {
  computeBlameOverlayLayout,
  computeHoverCardAlignOffset,
  findBlameRange,
  findLastVisibleCharOffset,
  resolveBlameLine,
} from "./libs";

const SHA_A = "aaaaaaa111111111111111111111111111111111";
const SHA_B = "bbbbbbb222222222222222222222222222222222";
const SHA_ZERO = "0000000000000000000000000000000000000000";

const SAMPLE_BLAME: Blame = {
  commits: {
    [SHA_A]: {
      author: "Alice",
      time: 1_700_000_000,
      summary: "Initial commit",
      filename: "src/old-name.ts",
      prev_sha: null,
      prev_filename: null,
      uncommitted: false,
    },
    [SHA_B]: {
      author: "Bob",
      time: 1_700_086_400,
      summary: "Refactor viewer",
      filename: "",
      prev_sha: SHA_A,
      prev_filename: "src/old-name.ts",
      uncommitted: false,
    },
    [SHA_ZERO]: {
      author: "",
      time: 0,
      summary: "",
      filename: "",
      prev_sha: null,
      prev_filename: null,
      uncommitted: true,
    },
  },
  ranges: [
    [1, 5, SHA_A],
    [6, 1, SHA_B],
    [7, 10, SHA_ZERO],
    [17, 3, SHA_A],
  ],
  has_ignore_revs: false,
};

describe("line-blame-overlay libs", () => {
  it("findBlameRange locates first, middle, boundary, and missing lines via binary search", () => {
    assert.deepEqual(findBlameRange(SAMPLE_BLAME.ranges, 1), [1, 5, SHA_A]);
    assert.deepEqual(findBlameRange(SAMPLE_BLAME.ranges, 5), [1, 5, SHA_A]);
    assert.deepEqual(findBlameRange(SAMPLE_BLAME.ranges, 6), [6, 1, SHA_B]);
    assert.deepEqual(findBlameRange(SAMPLE_BLAME.ranges, 16), [7, 10, SHA_ZERO]);
    assert.deepEqual(findBlameRange(SAMPLE_BLAME.ranges, 19), [17, 3, SHA_A]);
    assert.equal(findBlameRange(SAMPLE_BLAME.ranges, 0), undefined);
    assert.equal(findBlameRange(SAMPLE_BLAME.ranges, 20), undefined);
    assert.equal(findBlameRange([], 1), undefined);
  });

  it("resolveBlameLine formats committed, renamed, uncommitted, and missing lines", () => {
    assert.deepEqual(resolveBlameLine(SAMPLE_BLAME, 10, "src/new-name.ts", "date"), {
      text: "尚未提交的改动",
      commit: null,
    });

    const renamed = resolveBlameLine(SAMPLE_BLAME, 2, "src/new-name.ts", "date");
    assert.ok(renamed);
    assert.ok(renamed.text.startsWith("Alice，"));
    assert.ok(renamed.text.endsWith(" · Initial commit"));
    assert.equal(renamed.commit?.sha, SHA_A);
    assert.equal(renamed.commit?.shortSha, "aaaaaaa");
    assert.equal(renamed.commit?.targetPath, "src/old-name.ts");

    const fallbackPath = resolveBlameLine(SAMPLE_BLAME, 6, "src/new-name.ts", "date");
    assert.equal(fallbackPath?.commit?.targetPath, "src/new-name.ts");
    assert.equal(fallbackPath?.commit?.shortSha, "bbbbbbb");
    assert.equal(fallbackPath?.commit?.prevSha, SHA_A);
    assert.equal(fallbackPath?.commit?.prevFilename, "src/old-name.ts");

    assert.equal(resolveBlameLine(SAMPLE_BLAME, 99, "src/new-name.ts", "date"), null);
  });

  it("findLastVisibleCharOffset skips trailing whitespace and preserves surrogate pairs", () => {
    assert.deepEqual(findLastVisibleCharOffset("const x = 1;"), [11, 12]);
    assert.deepEqual(findLastVisibleCharOffset("const x = 1;   \t\n"), [11, 12]);
    assert.equal(findLastVisibleCharOffset("   \t\r\n"), null);
    assert.equal(findLastVisibleCharOffset(""), null);
    // Emoji is a UTF-16 surrogate pair (2 code units)
    const emojiLine = "hi 🎉  ";
    const span = findLastVisibleCharOffset(emojiLine);
    assert.deepEqual(span, [3, 5]);
    assert.equal(emojiLine.slice(span[0], span[1]), "🎉");
  });

  it("computeBlameOverlayLayout positions after code on single-line and wrapped rows", () => {
    const base = {
      host: { left: 100, top: 50 },
      viewport: { left: 100, top: 50, width: 800, height: 400 },
      lineHeight: 20,
      gap: 36,
      rightPadding: 16,
      minWidth: 64,
      minLeftPadding: 12,
    };

    // Single-line code ending at viewport x=320 -> host-local left = (320 - 100) + 36 = 256
    assert.deepEqual(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 130, paddingLeft: 8 },
        lastChar: { right: 320, top: 132.5, height: 15 },
      }),
      { left: 256, top: 80, maxWidth: 528 },
    );

    // Wrapped 3-line row: lastChar on visual row 2 (top = 130 + 2*20 + 2.5 = 172.5)
    assert.deepEqual(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 130, paddingLeft: 8 },
        lastChar: { right: 260, top: 172.5, height: 15 },
      }),
      { left: 196, top: 120, maxWidth: 588 },
    );

    // Empty line starts cleanly at code paddingLeft with no extra gap
    assert.deepEqual(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 150, paddingLeft: 8 },
        lastChar: null,
      }),
      { left: 56, top: 100, maxWidth: 728 },
    );
  });

  it("computeBlameOverlayLayout hides when space is insufficient or row is vertically clipped", () => {
    const base = {
      host: { left: 100, top: 50 },
      viewport: { left: 100, top: 82, width: 500, height: 300 }, // FindBar occupies top 32px
      lineHeight: 20,
      gap: 36,
      rightPadding: 16,
      minWidth: 64,
      minLeftPadding: 12,
    };

    // Too close to right edge: left = 490 - 100 + 36 = 426, maxWidth = 500 - 16 - 426 = 58 < 64
    assert.equal(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 120, paddingLeft: 8 },
        lastChar: { right: 490, top: 122, height: 16 },
      }),
      null,
    );

    // Row sits behind FindBar (above viewport.top = 82)
    assert.equal(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 70, paddingLeft: 8 },
        lastChar: { right: 240, top: 72, height: 16 },
      }),
      null,
    );

    // Row extends past bottom of viewport (82 + 300 = 382)
    assert.equal(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 148, top: 370, paddingLeft: 8 },
        lastChar: { right: 240, top: 372, height: 16 },
      }),
      null,
    );

    // Horizontally scrolled past short line: clamps left to viewLeft + minLeftPadding
    assert.deepEqual(
      computeBlameOverlayLayout({
        ...base,
        line: { left: 40, top: 120, paddingLeft: 8 },
        lastChar: { right: 60, top: 122, height: 16 },
      }),
      { left: 12, top: 70, maxWidth: 472 },
    );
  });

  it("computeHoverCardAlignOffset centers card over cursor and clamps within label bounds", () => {
    // Cursor near left edge -> 0
    assert.equal(computeHoverCardAlignOffset(320, 300, 500, 320), 0);
    // Cursor in middle of wide label -> centered over cursor (250 - 160 = 90)
    assert.equal(computeHoverCardAlignOffset(550, 300, 500, 320), 90);
    // Cursor near right edge of wide label -> centered (460 - 160 = 300)
    assert.equal(computeHoverCardAlignOffset(760, 300, 500, 320), 300);
    // Short label narrower than card -> 0
    assert.equal(computeHoverCardAlignOffset(390, 300, 120, 320), 0);
  });
});

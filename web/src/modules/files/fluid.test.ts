import assert from "node:assert/strict";
import test from "node:test";
import type { FileDiffMetadata, Hunk } from "@pierre/diffs";

import {
  alignedAt,
  alignedLength,
  alignment,
  type Block,
  changedLinesCss,
  diffBlocks,
  findSegment,
  foldGaps,
  keptLineNumbers,
  oneSided,
  sideAt,
} from "./fluid";

function makeDiff(opts: { oldLines: string[]; newLines: string[]; hunks: Hunk[] }): FileDiffMetadata {
  return {
    name: "sample.ts",
    type: "change",
    hunks: opts.hunks,
    splitLineCount: Math.max(opts.oldLines.length, opts.newLines.length),
    unifiedLineCount: opts.newLines.length,
    isPartial: false,
    deletionLines: opts.oldLines,
    additionLines: opts.newLines,
    deletionCharacterCount: opts.oldLines.reduce((n, l) => n + l.length, 0),
    additionCharacterCount: opts.newLines.reduce((n, l) => n + l.length, 0),
  };
}

function makeSampleDiff(): FileDiffMetadata {
  // Old (10 lines): 0..9 -> line 3..4 replaced with 3 new lines (add/mod), line 8 deleted
  const oldLines = Array.from({ length: 10 }, (_, i) => `old ${i + 1}\n`);
  // New (10 lines): 0..1 same, 2..4 new (3 lines replacing 2), 5..7 same (old 5..7), 8..9 same (old 9..10)
  const newLines = [
    "old 1\n",
    "old 2\n",
    "new A\n",
    "new B\n",
    "new C\n",
    "old 5\n",
    "old 6\n",
    "old 7\n",
    "old 9\n",
    "old 10\n",
  ];
  const hunk1: Hunk = {
    collapsedBefore: 1,
    additionStart: 2,
    additionCount: 5,
    additionLines: 3,
    additionLineIndex: 1,
    deletionStart: 2,
    deletionCount: 4,
    deletionLines: 2,
    deletionLineIndex: 1,
    hunkContent: [
      { type: "context", lines: 1, additionLineIndex: 1, deletionLineIndex: 1 },
      { type: "change", deletions: 2, deletionLineIndex: 2, additions: 3, additionLineIndex: 2 },
      { type: "context", lines: 1, additionLineIndex: 5, deletionLineIndex: 4 },
    ],
    splitLineStart: 1,
    splitLineCount: 5,
    unifiedLineStart: 1,
    unifiedLineCount: 5,
    noEOFCRDeletions: false,
    noEOFCRAdditions: false,
  };
  const hunk2: Hunk = {
    collapsedBefore: 1,
    additionStart: 7,
    additionCount: 2,
    additionLines: 0,
    additionLineIndex: 6,
    deletionStart: 7,
    deletionCount: 3,
    deletionLines: 1,
    deletionLineIndex: 6,
    hunkContent: [
      { type: "context", lines: 1, additionLineIndex: 6, deletionLineIndex: 6 },
      { type: "change", deletions: 1, deletionLineIndex: 7, additions: 0, additionLineIndex: 7 },
      { type: "context", lines: 1, additionLineIndex: 7, deletionLineIndex: 8 },
    ],
    splitLineStart: 7,
    splitLineCount: 3,
    unifiedLineStart: 7,
    unifiedLineCount: 3,
    noEOFCRDeletions: false,
    noEOFCRAdditions: false,
  };
  return makeDiff({ oldLines, newLines, hunks: [hunk1, hunk2] });
}

test("diffBlocks extracts mod, del, and add blocks in file order", () => {
  const diff = makeSampleDiff();
  assert.deepEqual(diffBlocks(diff), [
    { kind: "mod", old: { at: 2, count: 2 }, new: { at: 2, count: 3 } },
    { kind: "del", old: { at: 7, count: 1 }, new: { at: 7, count: 0 } },
  ]);
});

test("alignment, sideAt, and alignedAt map coordinates consistently", () => {
  const blocks: Block[] = [
    { kind: "mod", old: { at: 2, count: 2 }, new: { at: 2, count: 4 } },
    { kind: "add", old: { at: 6, count: 0 }, new: { at: 8, count: 3 } },
  ];
  // old: 8 lines, new: 13 lines
  // [0..2] unchanged (len 2)
  // [2..6] mod (len 4: old 2..4, new 2..6)
  // [6..8] unchanged (len 2: old 4..6, new 6..8)
  // [8..11] add (len 3: old 6..6, new 8..11)
  // [11..13] tail (len 2: old 6..8, new 11..13)
  const segs = alignment(blocks, 8, 13);
  assert.equal(alignedLength(segs), 13);
  assert.equal(findSegment(segs, 0)?.v0, 0);
  assert.equal(findSegment(segs, 9)?.v0, 8);

  // Midpoint of mod block: v = 4 => old = 3, new = 4
  assert.equal(sideAt(segs, 4, "old"), 3);
  assert.equal(sideAt(segs, 4, "new"), 4);
  assert.equal(alignedAt(segs, 3, "old"), 4);
  assert.equal(alignedAt(segs, 4, "new"), 4);

  // Inside add-only block (v in 8..11): old stays pinned at line 6, new advances linearly
  assert.equal(sideAt(segs, 9.5, "old"), 6);
  assert.equal(sideAt(segs, 9.5, "new"), 9.5);
  assert.equal(alignedAt(segs, 9.5, "new"), 9.5);

  // Clamping at boundaries
  assert.equal(sideAt(segs, -5, "old"), 0);
  assert.equal(sideAt(segs, 99, "new"), 13);
});

test("keptLineNumbers and oneSided preserve unchanged mapping and hunk counts", () => {
  const diff = makeSampleDiff();
  const keptNew = keptLineNumbers(diff, "new");
  // New lines 2,3,4 (0-based) are changed, so kept 1-based lines are 1,2,6,7,8,9,10
  assert.deepEqual([...keptNew], [1, 2, 6, 7, 8, 9, 10]);

  const newCol = oneSided(diff, "new", "new-key");
  assert.equal(newCol.additionLines.length, 10);
  assert.equal(newCol.deletionLines.length, 7);
  assert.equal(newCol.hunks.length, 2);
  assert.equal(newCol.hunks[0].additionLines, 3);
  assert.equal(newCol.hunks[0].deletionLines, 0);
  // Hunk 2 has 0 additions and 2 context lines on new side
  assert.equal(newCol.hunks[1].additionLines, 0);
  assert.equal(newCol.hunks[1].additionCount, 2);
});

test("foldGaps computes outer and inter-hunk gaps including zero-count sides", () => {
  const diff = makeSampleDiff();
  assert.deepEqual(foldGaps(diff, "new"), [
    { from: 1, to: 1 },
    { from: 9, to: 10 },
  ]);

  // Add-only hunk at line 5 (old has deletionCount = 0 at deletionStart = 4)
  const addOnly = makeDiff({
    oldLines: Array.from({ length: 8 }, (_, i) => `${i}\n`),
    newLines: Array.from({ length: 10 }, (_, i) => `${i}\n`),
    hunks: [
      {
        collapsedBefore: 4,
        additionStart: 5,
        additionCount: 2,
        additionLines: 2,
        additionLineIndex: 4,
        deletionStart: 4,
        deletionCount: 0,
        deletionLines: 0,
        deletionLineIndex: 4,
        hunkContent: [{ type: "change", deletions: 0, deletionLineIndex: 4, additions: 2, additionLineIndex: 4 }],
        splitLineStart: 4,
        splitLineCount: 2,
        unifiedLineStart: 4,
        unifiedLineCount: 2,
        noEOFCRDeletions: false,
        noEOFCRAdditions: false,
      },
    ],
  });
  assert.deepEqual(foldGaps(addOnly, "old"), [
    { from: 1, to: 4 },
    { from: 5, to: 8 },
  ]);
});

test("changedLinesCss formats bars/classic styles and omits past 10,000 lines", () => {
  const blocks: Block[] = [{ kind: "mod", old: { at: 0, count: 1 }, new: { at: 0, count: 2 } }];
  const bars = changedLinesCss(blocks, "new", "bars");
  assert.match(bars, /\[data-line="1"\],\[data-line="2"\]/);
  assert.match(bars, /box-shadow:inset 3px 0 0 var\(--git-mod\)/);

  const classic = changedLinesCss(blocks, "old", "classic");
  assert.match(classic, /padding-left:16px/);
  assert.match(classic, /content:"~"/);

  const huge: Block[] = [{ kind: "add", old: { at: 0, count: 0 }, new: { at: 0, count: 10_001 } }];
  assert.equal(changedLinesCss(huge, "new", "bars"), "");
});

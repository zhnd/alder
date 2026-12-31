import assert from "node:assert/strict";
import test from "node:test";
import type { FileDiffMetadata, Hunk } from "@pierre/diffs";

import { alignedAt, alignedLength, alignment, type Block, diffBlocks, findSegment, sideAt } from "./fluid";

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
  const oldLines = Array.from({ length: 10 }, (_, i) => `old ${i + 1}\n`);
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
  const segs = alignment(blocks, 8, 13);
  assert.equal(alignedLength(segs), 13);
  assert.equal(findSegment(segs, 0)?.v0, 0);
  assert.equal(findSegment(segs, 9)?.v0, 8);

  assert.equal(sideAt(segs, 4, "old"), 3);
  assert.equal(sideAt(segs, 4, "new"), 4);
  assert.equal(alignedAt(segs, 3, "old"), 4);
  assert.equal(alignedAt(segs, 4, "new"), 4);

  assert.equal(sideAt(segs, 9.5, "old"), 6);
  assert.equal(sideAt(segs, 9.5, "new"), 9.5);
  assert.equal(alignedAt(segs, 9.5, "new"), 9.5);

  assert.equal(sideAt(segs, -5, "old"), 0);
  assert.equal(sideAt(segs, 99, "new"), 13);
});

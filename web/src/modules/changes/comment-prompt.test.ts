import assert from "node:assert/strict";
import test from "node:test";

import { commentsPrompt, groupCommentsByRound, sortComments } from "./comment-prompt";
import type { ReviewComment } from "./comments-store.ts";

function makeComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: "c1",
    path: "src/app.ts",
    side: "additions",
    start: 10,
    end: 10,
    text: "Fix this",
    code: "const a = 1;\n",
    createdAt: 100,
    ...overrides,
  };
}

test("sortComments orders general notes first, then by path, file-level before line, then start and createdAt", () => {
  const items = [
    makeComment({ id: "3", path: "b.ts", start: 1 }),
    makeComment({ id: "2", path: "a.ts", start: 5, createdAt: 200 }),
    makeComment({ id: "1", path: "a.ts", start: 5, createdAt: 100 }),
    makeComment({ id: "0", path: "a.ts", start: 2 }),
    makeComment({ id: "f", path: "a.ts", start: 0, end: 0, code: "" }),
    makeComment({ id: "g", path: "", start: 0, end: 0, code: "" }),
  ];
  assert.deepEqual(
    sortComments(items).map((c) => c.id),
    ["g", "f", "0", "1", "2", "3"],
  );
});

test("commentsPrompt formats multi-file comments, deletions, suggestions, and long backtick fences", () => {
  const comments: ReviewComment[] = [
    makeComment({
      id: "1",
      path: "docs/note.md",
      side: "additions",
      start: 3,
      end: 5,
      code: "```ts\nconsole.log(1)\n```\n",
      text: "Check fence\n```suggestion\nconst x = 2;\n```",
    }),
    makeComment({
      id: "2",
      path: "src/lib.rs",
      side: "deletions",
      start: 12,
      end: 12,
      code: "let old = true;\n",
      text: "Keep this\n```suggestion\n\n```",
    }),
  ];

  const prompt = commentsPrompt("/repo/wt", comments);
  assert.match(prompt, /共 2 条，涉及 2 个文件/);
  assert.match(prompt, /工作区：\/repo\/wt/);
  assert.match(prompt, /## docs\/note\.md/);
  assert.match(prompt, /1\. 第 3–5 行：/);
  // Code contains ``` so fence must be at least ````
  assert.match(prompt, /````md\n```ts/);
  assert.match(prompt, /建议把上面这几行替换成：/);
  assert.match(prompt, /## src\/lib\.rs/);
  assert.match(prompt, /2\. 旧代码第 12 行（这次改动删掉或改写的部分）：/);
  assert.match(prompt, /建议删掉上面这几行。/);
});

test("commentsPrompt supports general notes, file-level comments, English, and compact @ref formats", () => {
  const comments: ReviewComment[] = [
    makeComment({ id: "g", path: "", start: 0, end: 0, code: "", text: "Add unit tests" }),
    makeComment({ id: "f", path: "src/a.ts", start: 0, end: 0, code: "", text: "Split module" }),
    makeComment({ id: "l", path: "src/a.ts", start: 4, end: 6, code: "foo()\n", text: "Rename foo" }),
  ];

  const zh = commentsPrompt("/repo", comments, "zh");
  assert.match(zh, /## 整体意见/);
  assert.match(zh, /1\. Add unit tests/);
  assert.match(zh, /2\. 文件整体意见：/);

  const en = commentsPrompt("/repo", comments, "en");
  assert.match(en, /3 total across 1 file/);
  assert.match(en, /## General/);
  assert.match(en, /2\. File-level note:/);
  assert.match(en, /3\. Lines 4–6:/);

  const compact = commentsPrompt("/repo", comments, "compact");
  assert.equal(compact, "- [General]: Add unit tests\n- @src/a.ts: Split module\n- @src/a.ts#L4-L6: Rename foo\n");
});

test("groupCommentsByRound orders newest rounds first and counts addressed items", () => {
  const list = [
    makeComment({ id: "r1a", path: "a.ts", status: "sent", round: 1, sentAt: 1000, addressed: "lines" }),
    makeComment({ id: "r1b", path: "b.ts", status: "sent", round: 1, sentAt: 1000 }),
    makeComment({ id: "r2a", path: "a.ts", status: "sent", round: 2, sentAt: 2000, addressed: "file" }),
    makeComment({ id: "old", path: "c.ts", status: "sent", sentAt: 500 }),
  ];
  const rounds = groupCommentsByRound(list);
  assert.deepEqual(
    rounds.map((r) => ({ round: r.round, count: r.comments.length, addressed: r.addressedCount, sentAt: r.sentAt })),
    [
      { round: 2, count: 1, addressed: 1, sentAt: 2000 },
      { round: 1, count: 2, addressed: 1, sentAt: 1000 },
      { round: 0, count: 1, addressed: 0, sentAt: 500 },
    ],
  );
  assert.deepEqual(
    rounds[1].files.map((f) => f.path),
    ["a.ts", "b.ts"],
  );
});

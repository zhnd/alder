import assert from "node:assert/strict";
import test from "node:test";

import { commentsPrompt, sortComments } from "./comment-prompt";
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

test("sortComments orders by path, start line, then createdAt", () => {
  const items = [
    makeComment({ id: "3", path: "b.ts", start: 1 }),
    makeComment({ id: "2", path: "a.ts", start: 5, createdAt: 200 }),
    makeComment({ id: "1", path: "a.ts", start: 5, createdAt: 100 }),
    makeComment({ id: "0", path: "a.ts", start: 2 }),
  ];
  assert.deepEqual(
    sortComments(items).map((c) => c.id),
    ["0", "1", "2", "3"],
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

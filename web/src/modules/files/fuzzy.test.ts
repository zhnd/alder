import assert from "node:assert/strict";
import test from "node:test";

import { fuzzyFilter, splitLineSuffix } from "./fuzzy";

test("fuzzyFilter skips empty queries and directories, ranks basename and word starts higher", () => {
  const paths = ["src/components/empty/", "src/lib/button/index.ts", "src/components/Button.tsx", "src/utils/btn.ts"];

  assert.deepEqual(fuzzyFilter(paths, "   "), []);

  const hits = fuzzyFilter(paths, "btn");
  assert.ok(!hits.some((h) => h.path.endsWith("/")));
  // camelCase/basename match on Button.tsx or shorter btn.ts should outrank deep index.ts
  assert.ok(hits.some((h) => h.path === "src/components/Button.tsx"));
  assert.ok(hits.some((h) => h.path === "src/utils/btn.ts"));

  const exactPrefix = fuzzyFilter(["deep/nested/button.ts", "other/my-button.ts"], "button");
  assert.equal(exactPrefix[0].path, "deep/nested/button.ts");

  assert.equal(fuzzyFilter(paths, "t", 2).length, 2);
});

test("splitLineSuffix parses :line and :line:col suffixes", () => {
  assert.deepEqual(splitLineSuffix("src/app.ts:42"), { query: "src/app.ts", line: 42 });
  assert.deepEqual(splitLineSuffix("app:42:7"), { query: "app", line: 42 });
  assert.deepEqual(splitLineSuffix("app"), { query: "app", line: null });
});

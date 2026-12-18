import assert from "node:assert/strict";
import test from "node:test";

import { elideDirectoryPath } from "./libs";

test("elideDirectoryPath keeps immediate parent segments and remaps match positions", () => {
  const dir = "packages/very-long-workspace-name/src/components/code-surface/find-bar";
  const idx = dir.indexOf("find-bar");
  const res = elideDirectoryPath(dir, [idx, idx + 1, idx + 2], 32);
  assert.ok(res.text.startsWith("…/"));
  assert.ok(res.text.endsWith("find-bar"));
  assert.ok(res.text.length <= 32);
  const newIdx = res.text.indexOf("find-bar");
  assert.deepEqual(res.positions, [newIdx, newIdx + 1, newIdx + 2]);

  // Short paths stay intact
  const short = elideDirectoryPath("src/lib", [0, 4], 48);
  assert.deepEqual(short, { text: "src/lib", positions: [0, 4] });
});

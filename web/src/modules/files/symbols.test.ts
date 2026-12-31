import assert from "node:assert/strict";
import test from "node:test";

import { filterSymbols, filterSymbolsWithMatch } from "./symbols";

test("filterSymbols ranks exact and prefix matches before substring and subsequence matches", () => {
  const syms = [
    { name: "useVisibleChanges", kind: "function" as const, line: 1, container: null },
    { name: "view", kind: "const" as const, line: 2, container: null },
    { name: "viewMode", kind: "const" as const, line: 3, container: null },
    { name: "previewPane", kind: "class" as const, line: 4, container: null },
  ];
  assert.deepEqual(
    filterSymbols(syms, "view").map((s) => s.name),
    ["view", "viewMode", "previewPane"],
  );
  const subseq = filterSymbolsWithMatch(syms, "uvc");
  assert.deepEqual(
    subseq.map((h) => [h.symbol.name, h.positions]),
    [["useVisibleChanges", [0, 3, 10]]],
  );
});

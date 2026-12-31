import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ReferenceHit } from "@/api";

import { basename, groupReferences, importHitCount } from "./libs";

const hit = (overrides: Partial<ReferenceHit>): ReferenceHit => ({
  path: "src/a.ts",
  line: 1,
  col: 0,
  end_col: 3,
  text: "foo()",
  kind: "reference",
  confidence: "direct",
  ...overrides,
});

describe("definition-picker libs", () => {
  it("groups references into definitions, direct usages, and textual matches", () => {
    const items: ReferenceHit[] = [
      hit({ path: "src/def.ts", line: 1, kind: "definition", confidence: "exact" }),
      hit({ path: "src/use.ts", line: 2, kind: "import", confidence: "direct" }),
      hit({ path: "src/use.ts", line: 5, kind: "reference", confidence: "direct" }),
      hit({ path: "src/other.ts", line: 8, kind: "reference", confidence: "textual" }),
    ];

    assert.equal(importHitCount(items), 1);

    const all = groupReferences(items, false);
    assert.deepEqual(
      all.map((g) => [g.id, g.hits.length]),
      [
        ["definitions", 1],
        ["direct", 2],
        ["textual", 1],
      ],
    );

    const filtered = groupReferences(items, true);
    assert.deepEqual(
      filtered.map((g) => [g.id, g.hits.length]),
      [
        ["definitions", 1],
        ["direct", 1],
        ["textual", 1],
      ],
    );
  });

  it("extracts basename cleanly", () => {
    assert.equal(basename("web/src/api/nav.ts"), "nav.ts");
    assert.equal(basename("main.rs"), "main.rs");
  });
});

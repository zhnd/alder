import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ReferenceHit } from "@/api";

import {
  basename,
  buildReferenceSections,
  computePopoverPosition,
  dirname,
  flattenReferenceRows,
  importHitCount,
  snippetParts,
} from "./nav-libs";

function hit(overrides: Partial<ReferenceHit> & Pick<ReferenceHit, "path" | "line">): ReferenceHit {
  return {
    col: 0,
    end_col: 8,
    text: "pub struct PathList {",
    kind: "reference",
    confidence: "direct",
    ...overrides,
  };
}

describe("nav-libs", () => {
  it("extracts basename and dirname cleanly", () => {
    assert.equal(basename("crates/alder-core/src/pathlist/mod.rs"), "mod.rs");
    assert.equal(dirname("crates/alder-core/src/pathlist/mod.rs"), "crates/alder-core/src/pathlist");
    assert.equal(basename("Cargo.toml"), "Cargo.toml");
    assert.equal(dirname("Cargo.toml"), "");
  });

  it("highlights multiple ranges and shifts long lines to keep the first match visible", () => {
    const line = "    pub(super) fn build(entries: Vec<(String, bool)>, truncated: bool) -> PathList {";
    const start = line.indexOf("PathList");
    const parts = snippetParts(line, [[start, start + "PathList".length]]);
    assert.equal(parts[0], "…");
    assert.ok(parts.some((p) => typeof p !== "string" && p.text === "PathList"));
  });

  it("merges duplicate hits on the same line into one row with multiple highlight ranges", () => {
    const text = "pub fn patch(root: &Path, last: &PathList, changed: &[String]) -> Result<PathList>";
    const first = text.indexOf("PathList");
    const second = text.lastIndexOf("PathList");

    const sections = buildReferenceSections(
      [
        hit({ path: "src/mod.rs", line: 31, kind: "definition", confidence: "exact" }),
        hit({ path: "src/patch.rs", line: 24, col: first, end_col: first + 8, text }),
        hit({ path: "src/patch.rs", line: 24, col: second, end_col: second + 8, text }),
        hit({ path: "src/patch.rs", line: 12, kind: "import", text: "use super::PathList;" }),
        hit({ path: "src/other.rs", line: 8, confidence: "textual", text: "let x = PathList::empty();" }),
      ],
      { hideImports: false, query: "" },
    );

    assert.equal(sections.length, 3);
    assert.equal(sections[0].id, "definitions");
    assert.equal(sections[1].id, "direct");
    assert.equal(sections[2].id, "textual");
    assert.equal(sections[1].files.length, 1);

    const patchFile = sections[1].files[0];
    assert.equal(patchFile.path, "src/patch.rs");
    assert.equal(patchFile.lines.length, 2);
    assert.equal(patchFile.hitCount, 3);

    const line24 = patchFile.lines[0];
    assert.equal(line24.line, 24);
    assert.equal(line24.hitCount, 2);
    assert.deepEqual(line24.ranges, [
      [first, first + 8],
      [second, second + 8],
    ]);
  });

  it("hides imports and filters by path or snippet text", () => {
    const hits = [
      hit({ path: "src/a.rs", line: 1, kind: "import", text: "use crate::PathList;" }),
      hit({ path: "src/a.rs", line: 10, text: "let list = PathList::new();" }),
      hit({ path: "src/b.rs", line: 20, text: "fn consume(p: &PathList)" }),
    ];
    assert.equal(importHitCount(hits), 1);

    const withoutImports = buildReferenceSections(hits, { hideImports: true, query: "" });
    assert.equal(withoutImports[0].hitCount, 2);

    const filteredByCode = buildReferenceSections(hits, { hideImports: true, query: "consume" });
    assert.equal(filteredByCode[0].files.length, 1);
    assert.equal(filteredByCode[0].files[0].path, "src/b.rs");

    const filteredByPath = buildReferenceSections(hits, { hideImports: true, query: "src/a" });
    assert.equal(filteredByPath[0].files.length, 1);
    assert.equal(filteredByPath[0].files[0].path, "src/a.rs");
  });

  it("flattens rows respecting collapsed files while keeping allLines complete for stepping", () => {
    const sections = buildReferenceSections(
      [hit({ path: "src/a.rs", line: 10 }), hit({ path: "src/a.rs", line: 20 }), hit({ path: "src/b.rs", line: 5 })],
      { hideImports: false, query: "" },
    );

    const flat = flattenReferenceRows(sections, new Set(["direct:src/a.rs"]));
    assert.equal(flat.uniqueFileCount, 2);
    assert.equal(flat.allLines.length, 3);
    assert.deepEqual(
      flat.rows.map((r) => r.kind),
      ["section", "file", "file", "line"],
    );
  });

  it("positions popover below anchor when room allows and flips above using bottom near bottom edge", () => {
    const below = computePopoverPosition({ x: 300, y: 200 }, { width: 1200, height: 800 }, { width: 480, height: 320 });
    assert.ok(below.top !== undefined && below.top > 200);
    assert.equal(below.bottom, undefined);
    assert.ok(below.left >= 12 && below.left + 480 <= 1200 - 12);

    const above = computePopoverPosition(
      { x: 1150, y: 740 },
      { width: 1200, height: 800 },
      { width: 480, height: 320 },
    );
    assert.equal(above.top, undefined);
    assert.ok(above.bottom !== undefined && above.bottom >= 800 - 740);
    assert.ok(above.left + 480 <= 1200 - 12);
  });
});

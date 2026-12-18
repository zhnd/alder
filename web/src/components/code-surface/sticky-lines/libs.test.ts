import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { activeScopesAtLine, extractScopes, sameActiveScopes } from "./libs";

describe("sticky-lines libs", () => {
  it("extracts nested TypeScript class and method scopes and resolves active headers", () => {
    const code = [
      "export class Viewer {", // 1
      "  private count = 0;", // 2
      "  renderRow(index: number) {", // 3
      "    const x = '{ not a brace }';", // 4
      "    const a = index + 1;", // 5
      "    const b = a * 2;", // 6
      "    return b;", // 7
      "  }", // 8
      "}", // 9
    ];
    const scopes = extractScopes(code, "viewer.ts");
    assert.equal(scopes.length, 2);
    assert.equal(scopes[0].startLine, 1);
    assert.equal(scopes[0].endLine, 9);
    assert.equal(scopes[1].startLine, 3);
    assert.equal(scopes[1].endLine, 8);

    // At line 1: nothing scrolled past yet
    assert.deepEqual(activeScopesAtLine(scopes, 1), []);
    // At line 5: both class and method are active
    assert.deepEqual(
      activeScopesAtLine(scopes, 5).map((s) => s.startLine),
      [1, 3],
    );
    // At line 9: method closed on 8, only class remains
    assert.deepEqual(
      activeScopesAtLine(scopes, 9).map((s) => s.startLine),
      [1],
    );
  });

  it("extracts multi-line Rust impl and fn signatures", () => {
    const code = [
      "impl Foo {", // 1
      "    pub fn compute(", // 2
      "        a: usize,", // 3
      "        b: usize,", // 4
      "    ) -> usize {", // 5
      "        let c = a + b;", // 6
      "        let d = c * 2;", // 7
      "        d", // 8
      "    }", // 9
      "}", // 10
    ];
    const scopes = extractScopes(code, "lib.rs");
    assert.deepEqual(
      scopes.map((s) => [s.startLine, s.endLine]),
      [
        [1, 10],
        [2, 9],
      ],
    );
    assert.deepEqual(
      activeScopesAtLine(scopes, 7).map((s) => s.startLine),
      [1, 2],
    );
  });

  it("extracts Python indentation-based scopes and Markdown headings", () => {
    const py = [
      "class Service:", // 1
      "    def run(self):", // 2
      "        x = 1", // 3
      "        y = 2", // 4
      "        return x + y", // 5
      "", // 6
      "def other():", // 7
      "    pass", // 8
    ];
    const pyScopes = extractScopes(py, "service.py");
    assert.deepEqual(
      pyScopes.map((s) => [s.startLine, s.endLine]),
      [
        [1, 6],
        [2, 6],
      ],
    );

    const md = ["# Title", "a", "b", "## Section", "c", "d", "e", "f"];
    const mdScopes = extractScopes(md, "README.md");
    assert.deepEqual(
      activeScopesAtLine(mdScopes, 7).map((s) => s.text),
      ["# Title", "## Section"],
    );
  });

  it("handles Rust lifetimes without confusing single quotes for strings", () => {
    const code = [
      "impl<'a> Parser<'a> {", // 1
      "    pub fn parse(input: &'a str) -> &'a str {", // 2
      "        let ch = '{';", // 3
      "        let _ = ch;", // 4
      "        input", // 5
      "    }", // 6
      "}", // 7
    ];
    const scopes = extractScopes(code, "parser.rs");
    assert.deepEqual(
      scopes.map((s) => [s.startLine, s.endLine]),
      [
        [1, 7],
        [2, 6],
      ],
    );
  });

  it("caps activeScopesAtLine to maxLines and compares cleanly via sameActiveScopes", () => {
    const scopes = [
      { startLine: 1, endLine: 100, text: "a", depth: 0 },
      { startLine: 2, endLine: 90, text: "b", depth: 1 },
      { startLine: 3, endLine: 80, text: "c", depth: 2 },
      { startLine: 4, endLine: 70, text: "d", depth: 3 },
    ];
    const active = activeScopesAtLine(scopes, 20, 3);
    assert.deepEqual(
      active.map((s) => s.startLine),
      [2, 3, 4],
    );
    assert.equal(sameActiveScopes(active, [...active]), true);
    assert.equal(sameActiveScopes(active, active.slice(0, 2)), false);
    assert.equal(sameActiveScopes(active, [{ ...active[0], text: "changed" }, active[1], active[2]]), false);
  });
});

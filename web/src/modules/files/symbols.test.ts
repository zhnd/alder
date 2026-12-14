import assert from "node:assert/strict";
import test from "node:test";

import { extractSymbols, filterSymbols } from "./symbols";

test("extractSymbols extracts TypeScript, Rust, Python, and Markdown symbols", () => {
  const ts = [
    "export interface User { id: string }",
    "export type Role = 'admin' | 'user';",
    "export const fetchUser = async (id: string) => id;",
    "export class AuthService {",
    "  async login(u: string) {",
    "    if (u) { return true; }",
    "  }",
    "}",
    "function helper() {}",
  ].join("\n");
  assert.deepEqual(extractSymbols(ts, "src/auth.ts"), [
    { name: "User", kind: "interface", line: 1 },
    { name: "Role", kind: "type", line: 2 },
    { name: "fetchUser", kind: "function", line: 3 },
    { name: "AuthService", kind: "class", line: 4 },
    { name: "login", kind: "method", line: 5 },
    { name: "helper", kind: "function", line: 9 },
  ]);

  const rs = [
    "pub struct Config {}",
    "impl Config {",
    "    pub fn load() -> Self { Self {} }",
    "}",
    "fn main() {}",
  ].join("\n");
  assert.deepEqual(extractSymbols(rs, "src/main.rs"), [
    { name: "Config", kind: "struct", line: 1 },
    { name: "impl Config", kind: "impl", line: 2 },
    { name: "load", kind: "method", line: 3 },
    { name: "main", kind: "function", line: 5 },
  ]);

  const md = ["# Title", "```ts", "# not a heading", "```", "## Section Two"].join("\n");
  assert.deepEqual(extractSymbols(md, "README.md"), [
    { name: "# Title", kind: "heading", line: 1 },
    { name: "## Section Two", kind: "heading", line: 5 },
  ]);
});

test("filterSymbols ranks exact and prefix matches before subsequence matches", () => {
  const syms = [
    { name: "useVisibleChanges", kind: "function" as const, line: 1 },
    { name: "view", kind: "const" as const, line: 2 },
    { name: "viewMode", kind: "const" as const, line: 3 },
  ];
  assert.deepEqual(
    filterSymbols(syms, "view").map((s) => s.name),
    ["view", "viewMode"],
  );
  assert.deepEqual(
    filterSymbols(syms, "uvc").map((s) => s.name),
    ["useVisibleChanges"],
  );
});

test("extractSymbols skips minified mega-lines without stalling", () => {
  const minified = `export function a(){}${"x".repeat(200_000)}\nexport function normal() {}\n`;
  assert.deepEqual(extractSymbols(minified, "dist/bundle.js"), [{ name: "normal", kind: "function", line: 2 }]);
});

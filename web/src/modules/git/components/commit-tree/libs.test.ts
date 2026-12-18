import assert from "node:assert/strict";
import test from "node:test";

import type { DirEntry } from "@/api";

import { flattenCommitTree } from "./libs";

const dir = (name: string, path = name): DirEntry => ({ name, path, kind: "dir" });
const file = (name: string, path = name): DirEntry => ({ name, path, kind: "file" });

test("flattenCommitTree expands loaded directories, marks loading/error states, and carries status", () => {
  const root = [dir("src"), dir("empty"), file("README.md")];
  const expanded = new Set(["src", "empty"]);
  const loaded = new Map<string, { entries?: readonly DirEntry[]; error?: string }>([
    ["src", { entries: [file("app.ts", "src/app.ts")] }],
  ]);
  const status = new Map([["src/app.ts", "M"]]);

  const rows = flattenCommitTree(root, expanded, loaded, status);
  assert.deepEqual(
    rows.map((r) => (r.kind === "entry" ? `${r.depth}:${r.entry.path}:${r.status ?? ""}` : `${r.depth}:${r.kind}`)),
    ["0:src:", "1:src/app.ts:M", "0:empty:", "1:loading", "0:README.md:"],
  );
});

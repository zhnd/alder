import assert from "node:assert/strict";
import test from "node:test";
import type { FileDiffMetadata } from "@pierre/diffs";
import type { Change } from "@/api";

import {
  applySuggestion,
  buildChangeTree,
  filterChanges,
  flattenChangeTree,
  foldReason,
  groupKey,
  groupsOf,
  holds,
  kindIn,
  linesOf,
  locate,
  partOf,
  splitLines,
  splitSuggestions,
  stillReads,
  suggestionBlock,
  treeOrder,
} from "./libs";
import type { ChangeRowItem } from "./types.ts";

const ch = (path: string, extra: Partial<Change> = {}): Change => ({
  path,
  old_path: null,
  kind: "modified",
  staged: null,
  unstaged: "modified",
  head_oid: null,
  index_oid: null,
  generated: null,
  mtime_ms: null,
  ...extra,
});

test("groupsOf, kindIn, partOf, and groupKey handle staged, unstaged, and conflicted files", () => {
  const conflict = ch("c.ts", { kind: "conflicted", staged: "modified", unstaged: "modified" });
  assert.deepEqual(groupsOf(conflict), ["merge"]);
  assert.equal(partOf(conflict, "merge"), null);

  const both = ch("both.ts", { staged: "added", unstaged: "modified" });
  assert.deepEqual(groupsOf(both), ["staged", "changes"]);
  assert.equal(kindIn(both, "staged"), "added");
  assert.equal(kindIn(both, "changes"), "modified");
  assert.equal(partOf(both, "staged"), "staged");
  assert.equal(partOf(both, "changes"), "unstaged");

  const stagedOnly = ch("s.ts", { staged: "deleted", unstaged: null });
  assert.deepEqual(groupsOf(stagedOnly), ["staged"]);
  assert.equal(partOf(stagedOnly, "staged"), null);
  assert.equal(groupKey("staged", "s.ts"), "staged:s.ts");
});

test("filterChanges, buildChangeTree, flattenChangeTree, treeOrder, and holds", () => {
  const files = [ch("web/src/a.ts"), ch("web/src/b.ts"), ch("README.md")];
  assert.equal(filterChanges(files, "  SRC ").length, 2);

  const tree = buildChangeTree(files);
  const recentTree = buildChangeTree(
    [
      ch("alpha/old.ts", { mtime_ms: 100 }),
      ch("zeta/new.ts", { mtime_ms: 500 }),
      ch("alpha/mid.ts", { mtime_ms: 300 }),
    ],
    (c) => c.mtime_ms ?? 0,
  );
  assert.deepEqual(
    treeOrder(recentTree).map((c) => c.path),
    ["zeta/new.ts", "alpha/mid.ts", "alpha/old.ts"],
  );
  const webDir = tree.dirs.get("web");
  assert.ok(webDir);
  assert.equal(webDir.name, "web/src");
  assert.equal(webDir.path, "web/src");
  assert.equal(holds(webDir.path, "web/src/a.ts"), true);
  assert.equal(holds(webDir.path, "web/other.ts"), false);

  const allOpen: ChangeRowItem[] = [];
  flattenChangeTree(tree, "changes", 0, new Set(), allOpen);
  assert.deepEqual(
    allOpen.map((r) => r.key),
    ["d:changes:web/src", "changes:web/src/a.ts", "changes:web/src/b.ts", "changes:README.md"],
  );

  const closedFolder: ChangeRowItem[] = [];
  flattenChangeTree(tree, "changes", 0, new Set(["changes:web/src"]), closedFolder);
  assert.deepEqual(
    closedFolder.map((r) => r.key),
    ["d:changes:web/src", "changes:README.md"],
  );

  assert.deepEqual(
    treeOrder(tree).map((c) => c.path),
    ["web/src/a.ts", "web/src/b.ts", "README.md"],
  );
});

test("foldReason respects gitattributes override, lock files, and generated patterns", () => {
  assert.equal(foldReason("src/main.ts", true), "生成的文件");
  assert.equal(foldReason("pnpm-lock.yaml", false), null);
  assert.equal(foldReason("pnpm-lock.yaml", null), "锁文件");
  assert.equal(foldReason("dist/app.min.js", null), "生成的文件");
  assert.equal(foldReason("pkg/api/service.pb.go", null), "生成的文件");
  assert.equal(foldReason("src/__generated__/schema.ts", null), "生成的文件");
  assert.equal(foldReason("src/index.ts", null), null);
});

test("splitLines and locate track moved lines, tie-break nearest, and guard blank lines", () => {
  const lines = splitLines("a\nb\nc\nd\ne\nf\n");
  assert.deepEqual(lines, ["a", "b", "c", "d", "e", "f"]);

  // Exact match
  assert.equal(locate(lines, ["c", "d"], 3), 3);
  // Moved down
  assert.equal(locate(lines, ["c", "d"], 1), 3);
  // Moved up
  assert.equal(locate(lines, ["b", "c"], 5), 2);
  // Nearest match wins when duplicated (appears at line 2 and line 6)
  assert.equal(locate(["x", "hit", "y", "z", "w", "hit"], ["hit"], 5), 6);
  // Missing / changed returns null
  assert.equal(locate(lines, ["c", "changed"], 3), null);
  // Blank-only lines never migrate elsewhere
  assert.equal(locate(["a", "", "b", ""], [""], 4), 4);
  assert.equal(locate(["a", "", "b", "c"], [""], 4), null);
});

test("splitSuggestions, suggestionBlock, linesOf, and stillReads", () => {
  const raw = "First note\n```suggestion\nconst x = 2;\n```\nAfter note";
  assert.deepEqual(splitSuggestions(raw), [
    { kind: "text", text: "First note" },
    { kind: "suggestion", code: "const x = 2;" },
    { kind: "text", text: "After note" },
  ]);
  assert.equal(suggestionBlock("a()\n"), "```suggestion\na()\n```");

  const fakeDiff = {
    additionLines: ["one\n", "two\n", "three\n"],
    deletionLines: ["old1\n", "old2\n"],
  } as unknown as FileDiffMetadata;
  assert.equal(linesOf(fakeDiff, "additions", 2, 3), "two\nthree\n");
  assert.equal(stillReads(fakeDiff, "additions", { start: 2, end: 3, code: "two\r\nthree\r\n" }), true);
  assert.equal(stillReads(fakeDiff, "deletions", { start: 1, end: 1, code: "changed" }), false);
});

test("applySuggestion replaces relocated lines, handles deletions, preserves CRLF, and rejects mismatches", () => {
  // Exact replacement preserving trailing newline
  assert.equal(applySuggestion("a\nb\nc\n", { start: 2, code: "b\n" }, "B1\nB2"), "a\nB1\nB2\nc\n");
  // Relocates when lines shifted down
  assert.equal(applySuggestion("header\na\nb\nc\n", { start: 2, code: "b\n" }, "B"), "header\na\nB\nc\n");
  // Empty replacement deletes the lines
  assert.equal(applySuggestion("a\nb\nc\n", { start: 2, code: "b\n" }, ""), "a\nc\n");
  // Preserves CRLF and missing trailing newline
  assert.equal(applySuggestion("a\r\nb\r\nc", { start: 2, code: "b\n" }, "B"), "a\r\nB\r\nc");
  // Returns null if disk code no longer matches
  assert.equal(applySuggestion("a\nchanged\nc\n", { start: 2, code: "b\n" }, "B"), null);
});

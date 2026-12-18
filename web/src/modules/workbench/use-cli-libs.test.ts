import assert from "node:assert/strict";
import test from "node:test";

import type { Worktree } from "@/api";

import { normalizeSlashes, pickCliWorktree, relativeTo, resolveCliTarget } from "./use-cli-libs";

const wt = (path: string, is_main = false, bare = false): Worktree => ({
  path,
  head: "abc",
  branch: "main",
  detached: false,
  is_main,
  bare,
  locked: false,
  prunable: false,
});

test("normalizeSlashes and relativeTo handle POSIX and Windows paths cleanly", () => {
  assert.equal(normalizeSlashes("C:\\repo\\sub\\"), "C:/repo/sub");
  assert.equal(relativeTo("/repo/wt", "/repo/wt/src/app.ts"), "src/app.ts");
  assert.equal(relativeTo("/repo/wt", "/repo/wt-other/src/app.ts"), null);
});

test("pickCliWorktree prefers deepest matching non-bare worktree", () => {
  const list = [wt("/repo", true), wt("/repo/.worktrees/feat")];
  assert.equal(pickCliWorktree(list, "/repo/.worktrees/feat/src", "/repo"), "/repo/.worktrees/feat");
  assert.equal(pickCliWorktree(list, "/repo/src", "/repo"), "/repo");
});

test("resolveCliTarget routes changes, log, open, and blame intents cleanly", () => {
  assert.deepEqual(
    resolveCliTarget(
      { kind: "blame", dir: "/repo/src", file: "/repo/src/a.ts", line: 12, sha: null },
      "proj1",
      "/repo",
      true,
    ),
    {
      route: "/",
      params: { project: "proj1", worktree: "/repo", path: "src/a.ts", line: "12" },
      relPath: "src/a.ts",
      enableBlame: true,
    },
  );
  assert.deepEqual(
    resolveCliTarget({ kind: "log", dir: "/repo", file: null, line: null, sha: "deadbeef" }, "proj1", "/repo", true),
    {
      route: "/git",
      params: { project: "proj1", worktree: "/repo", commit: "deadbeef" },
      relPath: null,
      enableBlame: false,
    },
  );
  // Plain folder falls back to Files view for git-only subcommands
  assert.equal(
    resolveCliTarget({ kind: "changes", dir: "/plain", file: null, line: null, sha: null }, "p", "/plain", false).route,
    "/",
  );
});

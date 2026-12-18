import assert from "node:assert/strict";
import test from "node:test";

import type { Worktree } from "@/api";

import { sortWorktreesByAttention, worktreeLocation } from "./libs";

function wt(path: string, branch: string): Worktree {
  return { path, branch, head: "abc", is_main: false, bare: false, detached: false, locked: false, prunable: false };
}

test("worktreeLocation shortens paths inside the main worktree", () => {
  assert.equal(worktreeLocation(wt("/repo/.worktrees/feat", "feat"), "/repo"), "./.worktrees/feat");
  assert.equal(worktreeLocation(wt("/other/feat", "feat"), "/repo"), "/other/feat");
});

test("sortWorktreesByAttention ranks editing, stale, and commented worktrees first stably", () => {
  const list = [wt("/a", "a"), wt("/b", "b"), wt("/c", "c"), wt("/d", "d")];
  const sorted = sortWorktreesByAttention(list, (p) => ({
    editing: p === "/d",
    stale: p === "/c" ? 2 : 0,
    comments: p === "/b" ? 1 : 0,
  }));
  assert.deepEqual(
    sorted.map((w) => w.path),
    ["/d", "/c", "/b", "/a"],
  );
});

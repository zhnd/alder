// Query keys in one place, so the live updates invalidate exactly what changed.

import type { CompareMode } from "@/generated/CompareMode";
import type { LogFilter } from "@/generated/LogFilter";
import type { LogScope } from "@/generated/LogScope";

import type { SearchOptions } from "./search";

export const keys = {
  projects: ["projects"] as const,
  worktrees: (projectPath: string) => ["worktrees", projectPath] as const,
  paths: (worktree: string) => ["paths", worktree] as const,
  fuzzyPaths: (worktree: string, query: string) => ["fuzzyPaths", worktree, query] as const,
  file: (worktree: string, path: string) => ["file", worktree, path] as const,
  fileSymbols: (worktree: string, path: string, draftKey?: string | null) =>
    draftKey !== undefined
      ? (["fileSymbols", worktree, path, draftKey] as const)
      : (["fileSymbols", worktree, path] as const),
  changes: (worktree: string) => ["changes", worktree] as const,
  checkpoints: (worktree: string) => ["checkpoints", worktree] as const,
  checkpointDiff: (worktree: string, id: string) => ["checkpointDiff", worktree, id] as const,
  diff: (worktree: string, path: string) => ["diff", worktree, path] as const,
  lineChanges: (worktree: string, path: string) => ["lineChanges", worktree, path] as const,
  search: (worktree: string, q: string, o: SearchOptions) => ["search", worktree, q, o] as const,
  log: (worktree: string, scope: LogScope, filter: LogFilter = {}) => ["log", worktree, scope, filter] as const,
  compare: (
    worktree: string,
    base: string,
    withUncommitted: boolean,
    target: string | null = null,
    mode: CompareMode = "merge_base",
  ) => ["compare", worktree, base, withUncommitted, target, mode] as const,
  forkPoint: (worktree: string, base: string) => ["forkPoint", worktree, base] as const,
  refs: (worktree: string, q: string) => ["refs", worktree, q] as const,
  repo: (worktree: string) => ["repo", worktree] as const,
  lineHistory: (worktree: string, path: string, start: number, end: number) =>
    ["lineHistory", worktree, path, start, end] as const,
  branches: (worktree: string, q: string) => ["branches", worktree, q] as const,
  remoteBranches: (worktree: string, q: string) => ["remoteBranches", worktree, q] as const,
  tags: (worktree: string, q: string) => ["tags", worktree, q] as const,
  stashes: (worktree: string) => ["stashes", worktree] as const,
  reflog: (worktree: string) => ["reflog", worktree] as const,
  treeEntries: (worktree: string, revision: string, dir = "") => ["treeEntries", worktree, revision, dir] as const,
  contributors: (worktree: string, days: number | null) => ["contributors", worktree, days] as const,
  show: (worktree: string, revision: string, path: string) => ["show", worktree, revision, path] as const,
  commit: (worktree: string, sha: string) => ["commit", worktree, sha] as const,
  patch: (worktree: string, sha: string, options = "") => ["patch", worktree, sha, options] as const,
  fileHistory: (worktree: string, path: string) => ["fileHistory", worktree, path] as const,
  blame: (worktree: string, path: string, revision: string | null = null, ignoreRevs = true) =>
    ["blame", worktree, path, revision, ignoreRevs] as const,
};

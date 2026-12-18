// Git history (read-only).

import type { Blame } from "@/generated/Blame";
import type { BranchInfo } from "@/generated/BranchInfo";
import type { CommitDetail } from "@/generated/CommitDetail";
import type { CommitPatch } from "@/generated/CommitPatch";
import type { CommitSummary } from "@/generated/CommitSummary";
import type { Compare } from "@/generated/Compare";
import type { CompareMode } from "@/generated/CompareMode";
import type { Contributors } from "@/generated/Contributors";
import type { DirEntry } from "@/generated/DirEntry";
import type { FileContent } from "@/generated/FileContent";
import type { FileDiff } from "@/generated/FileDiff";
import type { FileHistoryPage } from "@/generated/FileHistoryPage";
import type { ForkPoint } from "@/generated/ForkPoint";
import type { Listing } from "@/generated/Listing";
import type { LogFilter } from "@/generated/LogFilter";
import type { LogPage } from "@/generated/LogPage";
import type { LogScope } from "@/generated/LogScope";
import type { RefLabel } from "@/generated/RefLabel";
import type { ReflogEntry } from "@/generated/ReflogEntry";
import type { RepoInfo } from "@/generated/RepoInfo";
import type { StashInfo } from "@/generated/StashInfo";
import type { TagInfo } from "@/generated/TagInfo";

import { call } from "./client";

export const gitApi = {
  log: (worktree: string, scope: LogScope, skip: number, filter: LogFilter) =>
    call<LogPage>("git_log", {
      worktree,
      scope,
      skip,
      limit: filter.diff || filter.diff_regex ? 50 : 300,
      filter,
    }),
  compare: (
    worktree: string,
    base: string,
    withUncommitted: boolean,
    target: string | null = null,
    mode: CompareMode = "merge_base",
  ) => call<Compare>("git_compare", { worktree, base, target, with_uncommitted: withUncommitted, mode }),
  /** Where HEAD forked from `base`, and the ids of its own commits since. */
  forkPoint: (worktree: string, base: string) => call<ForkPoint>("git_fork_point", { worktree, base }),
  refs: (worktree: string, q: string) => call<RefLabel[]>("git_refs", { worktree, q }),
  repo: (worktree: string) => call<RepoInfo>("git_repo", { worktree }),
  branches: (worktree: string, q: string) => call<Listing<BranchInfo>>("git_branches", { worktree, q }),
  remoteBranches: (worktree: string, q: string) => call<Listing<BranchInfo>>("git_remote_branches", { worktree, q }),
  tags: (worktree: string, q: string) => call<Listing<TagInfo>>("git_tags", { worktree, q }),
  stashes: (worktree: string) => call<StashInfo[]>("git_stashes", { worktree }),
  reflog: (worktree: string, limit = 200) => call<ReflogEntry[]>("git_reflog", { worktree, limit }),
  treeEntries: (worktree: string, revision: string, dir = "") =>
    call<DirEntry[]>("git_tree_entries", { worktree, revision, dir: dir || null }),
  contributors: (worktree: string, days: number | null) => call<Contributors>("git_contributors", { worktree, days }),
  lineHistory: (worktree: string, path: string, start: number, end: number) =>
    call<CommitSummary[]>("git_line_history", { worktree, path, start, end }),
  /** File content at a revision; null when the file did not exist there. */
  show: (worktree: string, revision: string, path: string) =>
    call<FileContent | null>("git_show", { worktree, revision, path }),
  commit: (worktree: string, sha: string) => call<CommitDetail>("git_commit", { worktree, sha }),
  /** A commit's patch; `ignoreWhitespace` and `context` are the diff settings (git's `-w`, `-U`). */
  patch: (
    worktree: string,
    sha: string,
    { ignoreWhitespace, context }: { ignoreWhitespace: boolean; context: number },
  ) => call<CommitPatch>("git_patch", { worktree, sha, path: null, ignore_whitespace: ignoreWhitespace, context }),
  fileHistory: (worktree: string, path: string, skip: number) =>
    call<FileHistoryPage>("git_file_history", { worktree, path, skip, limit: 200 }),
  blob: (worktree: string, oid: string) => call<FileContent>("git_blob", { worktree, oid }),
  /**
   * A file's diff between two blobs: a side is a blob id, `"worktree"` (the
   * working tree's file, new side only) or null (the file does not exist there).
   */
  blobDiff: (
    worktree: string,
    path: string,
    old_path: string | null,
    sides: { old: string | null; new: string | null },
  ) => call<FileDiff>("git_blob_diff", { worktree, path, old_path, ...sides }),
  blame: (
    worktree: string,
    path: string,
    opts?: { revision?: string | null; ignoreWhitespace?: boolean; ignoreRevs?: boolean },
  ) =>
    call<Blame>("git_blame", {
      worktree,
      path,
      revision: opts?.revision ?? null,
      ignore_whitespace: opts?.ignoreWhitespace ?? true,
      ignore_revs: opts?.ignoreRevs ?? true,
    }),
};

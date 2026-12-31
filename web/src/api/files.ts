// A worktree's files: the path list, one file, git status and a file's diff.

import type { Change } from "@/generated/Change";
import type { CheckpointDiff } from "@/generated/CheckpointDiff";
import type { CheckpointSummary } from "@/generated/CheckpointSummary";
import type { FileContent } from "@/generated/FileContent";
import type { FileDiff } from "@/generated/FileDiff";
import type { FuzzyPathResult } from "@/generated/FuzzyPathResult";
import type { LineChanges } from "@/generated/LineChanges";
import type { PathList } from "@/generated/PathList";
import type { SinceReview } from "@/generated/SinceReview";

import { call, schemeUrl } from "./client";
import { decodePathListResponse } from "./path-list";

/** Where `rawUrl` reads a file from: the worktree, unless a revision or a blob id is given. */
export type RawSource = { version?: number; revision?: string; oid?: string };

export const filesApi = {
  /** The path list; `null` when it is still version `known`, the one the caller has. */
  paths: async (worktree: string, known: number | null = null): Promise<PathList | null> => {
    const raw = await call<ArrayBuffer>("paths", { worktree, known });
    return decodePathListResponse(raw);
  },
  /** Fuzzy-search file paths in Rust so Quick Open avoids loading the full path list into WebKit. */
  fuzzyPaths: (worktree: string, query: string, limit = 60) =>
    call<FuzzyPathResult>("fuzzy_paths", { worktree, query, limit }),
  /**
   * A file's bytes as a URL, for `<img>` and the PDF viewer. `version`
   * changes the URL when the file changed, so the webview loads it again.
   * With `revision`, the file as it was in that commit; with `oid`, that blob
   * (`path` then only gives the type): the sides of an image diff.
   */
  rawUrl: (worktree: string, path: string, { version, revision, oid }: RawSource = {}) =>
    schemeUrl("raw", { worktree, path, revision, oid, v: version ? String(version) : null }),
  file: (worktree: string, path: string) => call<FileContent>("file", { worktree, path }),
  /** Save a file's text from the editor; with `expected`, only if the file still reads so (else `file_changed`). */
  writeFile: (worktree: string, path: string, content: string, expected: string | null) =>
    call<void>("write_file", { worktree, path, content, expected }),
  /** The file tree's changes: an empty file, a folder, a rename or move, the trash. */
  createFile: (worktree: string, path: string) => call<void>("create_file", { worktree, path }),
  createDir: (worktree: string, path: string) => call<void>("create_dir", { worktree, path }),
  renamePath: (worktree: string, from: string, to: string) => call<void>("rename_path", { worktree, from, to }),
  trashPaths: (worktree: string, paths: string[]) => call<void>("trash_paths", { worktree, paths }),
  changes: (worktree: string) => call<Change[]>("changes", { worktree }),
  /** The working tree's file against HEAD, with the lines that changed. */
  diff: (worktree: string, path: string, old_path: string | null) =>
    call<FileDiff>("diff", { worktree, path, old_path }),
  /** Only the changed line ranges against HEAD (for the source view's gutter bars), without file texts. */
  lineChanges: (worktree: string, path: string, old_path: string | null) =>
    call<LineChanges | null>("line_changes", { worktree, path, old_path }),
};

/**
 * What a file read when it was marked reviewed, kept by the app (in its data
 * folder, never in the repository), so a later change by the agent can be
 * reviewed on its own.
 */
export const reviewApi = {
  /** Keep the file's text as reviewed; null: the file does not exist. */
  saveSnapshot: (worktree: string, path: string, content: string | null) =>
    call<void>("snapshot_save", { worktree, path, content }),
  dropSnapshot: (worktree: string, path: string) => call<void>("snapshot_drop", { worktree, path }),
  /** Forget every snapshot of a worktree. */
  dropSnapshots: (worktree: string) => call<void>("snapshot_drop_worktree", { worktree }),
  /** The file now against how it read when reviewed; null when no snapshot was kept. */
  diffSinceReview: (worktree: string, path: string) =>
    call<SinceReview | null>("diff_since_review", { worktree, path }),
  /** Which of the reviewed `paths` read otherwise than when they were reviewed. */
  snapshotsChanged: (worktree: string, paths: string[]) => call<string[]>("snapshots_changed", { worktree, paths }),
  /** Capture a worktree-wide turn checkpoint in app data (never writes inside .git). */
  checkpointCreate: (worktree: string, label: string | null = null) =>
    call<CheckpointSummary>("checkpoint_create", { worktree, label }),
  /** List saved checkpoints for this worktree, newest first. */
  checkpointList: (worktree: string) => call<CheckpointSummary[]>("checkpoint_list", { worktree }),
  /** Files that changed between a checkpoint and the current working tree. */
  checkpointDiff: (worktree: string, id: string) => call<CheckpointDiff>("checkpoint_diff", { worktree, id }),
  /** Diff of one file between a checkpoint and the current working tree. */
  checkpointFileDiff: (worktree: string, id: string, path: string) =>
    call<FileDiff>("checkpoint_file_diff", { worktree, id, path }),
  /** Delete a saved checkpoint. */
  checkpointDrop: (worktree: string, id: string) => call<void>("checkpoint_drop", { worktree, id }),
};

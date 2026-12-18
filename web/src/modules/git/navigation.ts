"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";

import { type CompareMode, queries } from "@/api";
import { useLocationParam, useNavigate } from "@/lib/state/location";
import { useOpenFile } from "@/modules/files/navigation";
import { useProjectEntry } from "@/modules/workbench/projects-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useIsGit, useOpenWorktree, useWorktree } from "@/modules/workbench/worktree";

import { hostName, webDirUrl, webFileUrl } from "./git-links";
import { updateGitView } from "./git-view-store";

/**
 * The Git details in the location, shown in the dialog over any view:
 * `commit` (a commit, or with `detailPath` one of its files), `revision` +
 * `detailPath` (a file at a revision), `compare` + `detailPath` (a file
 * compared with a base; `committedOnly=1` for committed work only, `compare`
 * alone is the Git view's compare).
 */
export function useDetailParams() {
  const modeParam = useLocationParam("compareMode");
  const compareMode: CompareMode = modeParam === "direct" ? "direct" : "merge_base";
  return {
    commit: useLocationParam("commit"),
    commitTree: useLocationParam("commitTree") === "1",
    detailPath: useLocationParam("detailPath"),
    revision: useLocationParam("revision"),
    compare: useLocationParam("compare"),
    compareTo: useLocationParam("compareTo"),
    compareMode,
    committedOnly: useLocationParam("committedOnly") === "1",
  };
}

export type OpenCommitOptions = {
  /** Current worktree path for following file history across renames (defaults to `detailPath`). */
  historyPath?: string;
  /** Optional 1-based line number in `historyPath`, enabling the line-history filter inside CommitFileDiff. */
  line?: number;
};

type CommitHistoryContextStore = {
  context: { historyPath: string; line: number | null } | null;
  set: (context: { historyPath: string; line: number | null } | null) => void;
};

/** Transient source-file context for `CommitFileDiff`'s collapsible file history sidebar. */
export const useCommitHistoryContext = create<CommitHistoryContextStore>()((set) => ({
  context: null,
  set: (context) => set({ context }),
}));

type FileHistorySelection = {
  worktree: string;
  filePath: string;
  sha: string;
  entryPath: string;
};

type FileHistorySelectionStore = {
  selection: FileHistorySelection | null;
  set: (selection: FileHistorySelection | null) => void;
};

/** Active commit selected in `/git`'s inline File History view (left timeline + right diff). */
export const useFileHistorySelection = create<FileHistorySelectionStore>()((set) => ({
  selection: null,
  set: (selection) => set({ selection }),
}));

/** Open a commit (or one of its files) in the dialog. */
export function useOpenCommit() {
  const navigate = useNavigate();
  return useCallback(
    (sha: string, detailPath: string | null = null, options?: OpenCommitOptions) => {
      useCommitHistoryContext
        .getState()
        .set(detailPath ? { historyPath: options?.historyPath ?? detailPath, line: options?.line ?? null } : null);
      navigate({ commit: sha, commitTree: null, detailPath, revision: null });
    },
    [navigate],
  );
}

/** Open a commit directly with its full historical repository file tree active. */
export function useOpenCommitTree() {
  const navigate = useNavigate();
  return useCallback(
    (sha: string) => {
      useCommitHistoryContext.getState().set(null);
      navigate({ commit: sha, commitTree: "1", detailPath: null, revision: null });
    },
    [navigate],
  );
}

/** Open a file as it was at a revision in the dialog. */
export function useOpenRevision() {
  const navigate = useNavigate();
  return useCallback(
    (sha: string, path: string) => navigate({ revision: sha, detailPath: path, commit: null, commitTree: null }),
    [navigate],
  );
}

/** Close the dialog; the compare base (`compare`) stays, it belongs to the Git view. */
export function useCloseDetail() {
  const navigate = useNavigate();
  return useCallback(() => {
    useCommitHistoryContext.getState().set(null);
    navigate({ commit: null, commitTree: null, detailPath: null, revision: null });
  }, [navigate]);
}

type LineRangeStore = {
  /** Lines whose history the File History tab shows instead of the whole file's (git log -L). */
  range: { path: string; start: number; end: number } | null;
  set: (range: LineRangeStore["range"]) => void;
};

export const useLineRange = create<LineRangeStore>()((set) => ({ range: null, set: (range) => set({ range }) }));

/** The Git view's File History tab, for `path` (opened) or the file open now. */
export function useShowFileHistory() {
  const navigate = useNavigate();
  const worktree = useOpenWorktree();
  const showSideBar = useSideBar((s) => s.show);
  return useCallback(
    (path?: string) => {
      updateGitView(worktree, { sideTab: "file" });
      showSideBar();
      const opening = path
        ? {
            path,
            line: null,
            oldPath: null,
            diff: null,
            commit: null,
            commitTree: null,
            detailPath: null,
            revision: null,
          }
        : {};
      navigate(opening, "/git");
    },
    [navigate, worktree, showSideBar],
  );
}

/** History of selected lines (git log -L) in the File History tab. */
export function useLineHistory() {
  const setRange = useLineRange((s) => s.set);
  const showFileHistory = useShowFileHistory();
  return useCallback(
    (path: string, start: number, end: number) => {
      setRange({ path, start, end });
      showFileHistory();
    },
    [setRange, showFileHistory],
  );
}

/** Compare the worktree with a ref in the Git view's main area. */
export function useCompareWith() {
  const navigate = useNavigate();
  const worktree = useOpenWorktree();
  return useCallback(
    (ref: string) => {
      updateGitView(worktree, { main: "compare", sideTab: "repo" });
      navigate(
        {
          compare: ref,
          compareTo: null,
          compareMode: null,
          committedOnly: null,
          detailPath: null,
          commit: null,
          commitTree: null,
          revision: null,
        },
        "/git",
      );
    },
    [navigate, worktree],
  );
}

/** Compare two arbitrary refs/commits in the Git view's Compare tab. */
export function useComparePair() {
  const navigate = useNavigate();
  const worktree = useOpenWorktree();
  return useCallback(
    (base: string, target: string, mode: CompareMode = "direct") => {
      updateGitView(worktree, { main: "compare", sideTab: "repo" });
      navigate(
        {
          compare: base,
          compareTo: target,
          compareMode: mode === "direct" ? "direct" : null,
          committedOnly: "1",
          detailPath: null,
          commit: null,
          commitTree: null,
          revision: null,
        },
        "/git",
      );
    },
    [navigate, worktree],
  );
}

/** Filter the Git view's graph by a branch or an author. */
export function useShowInGraph() {
  const worktree = useOpenWorktree();
  return useCallback(
    (graphQuery: string) => updateGitView(worktree, { graphQuery, main: "graph", sideTab: "repo" }),
    [worktree],
  );
}

/** Navigate to the Git graph filtered to commits touching `dir` (folder history). */
export function useShowFolderHistory() {
  const navigate = useNavigate();
  const worktree = useOpenWorktree();
  const showSideBar = useSideBar((s) => s.show);
  return useCallback(
    (dir: string) => {
      const graphQuery = dir ? (/\s/.test(dir) ? `file:"${dir}"` : `file:${dir}`) : "";
      updateGitView(worktree, { graphQuery, main: "graph", sideTab: "repo" });
      showSideBar();
      navigate({ commit: null, commitTree: null, detailPath: null, revision: null }, "/git");
    },
    [navigate, worktree, showSideBar],
  );
}

/** The https URL of `origin`, for "open on GitHub / CNB" (null when it has none). */
export function useRepoWeb() {
  const worktree = useOpenWorktree();
  const git = useIsGit();
  return useQuery({ ...queries.repo(worktree), enabled: git }).data?.web ?? null;
}

/** Remote web link builder for files and folders in the active worktree (null when no remote URL exists). */
export function useRemoteFileLink() {
  const { project, worktree } = useWorktree();
  const git = useIsGit();
  const entry = useProjectEntry(project);
  const repo = useQuery({ ...queries.repo(worktree ?? ""), enabled: !!worktree && git });
  const worktrees = useQuery({ ...queries.worktrees(entry?.path ?? ""), enabled: !!entry && !entry.error && git });
  const web = repo.data?.web ?? null;
  if (!web || !worktree) return null;
  const active = worktrees.data?.find((w) => w.path === worktree);
  const ref = active?.branch ?? active?.head ?? repo.data?.default_base?.replace(/^[^/]+\//, "") ?? "HEAD";
  return {
    host: hostName(web),
    fileUrl: (path: string, lines?: { start: number; end: number } | null) => webFileUrl(web, ref, path, lines),
    dirUrl: (dir: string) => webDirUrl(web, ref, dir),
  };
}

/** What a commit / file row can do (menus, keyboard). */
export type RowActions = {
  openCommit: (sha: string) => void;
  openCommitTree: (sha: string) => void;
  openFile: (sha: string, path: string) => void;
  openWorkingFile: (path: string) => void;
  showFileHistory: (path: string) => void;
  compareWith: (sha: string) => void;
  web: string | null;
};

/** The row actions, for the components that render commit and file rows. */
export function useGitActions(): RowActions {
  const openCommit = useOpenCommit();
  const openCommitTree = useOpenCommitTree();
  const openWorkingFile = useOpenFile();
  const showFileHistory = useShowFileHistory();
  const compareWith = useCompareWith();
  const web = useRepoWeb();
  return {
    openCommit: (sha) => openCommit(sha),
    openCommitTree,
    openFile: (sha, path) => openCommit(sha, path),
    openWorkingFile: (path) => openWorkingFile(path),
    showFileHistory: (path) => showFileHistory(path),
    compareWith,
    web,
  };
}

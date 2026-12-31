import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { type Change, queries } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useShowFileHistory, useShowFolderHistory } from "@/modules/git/navigation";
import { focusSearch, updateSearch } from "@/modules/search/search-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useEditorStore } from "../../editor-store";
import { useFileParams, useOpenDiff, useOpenFile, useRevealStore } from "../../navigation";
import type { ExplorerActions } from "./types";

function useExplorerActions(worktree: string, changes: Change[] | undefined): ExplorerActions {
  const navigate = useNavigate();
  const open = useOpenFile();
  const openDiff = useOpenDiff();
  const pin = useEditorStore((s) => s.pin);
  const showSideBar = useSideBar((s) => s.show);
  const showFileHistory = useShowFileHistory();
  const showFolderHistory = useShowFolderHistory();
  return {
    open: (path) => open(path),
    pin: (path) => pin(worktree, path),
    openDiff: (path) => openDiff(path, changes?.find((c) => c.path === path)?.old_path ?? null),
    findInFolder: (dir) => {
      updateSearch(worktree, { dir: dir || null, changed_only: false, path_filter: "" });
      showSideBar();
      focusSearch();
      navigate({}, "/search");
    },
    showFileHistory: (path) => showFileHistory(path),
    showFolderHistory: (dir) => showFolderHistory(dir),
  };
}

export function useService() {
  const worktree = useOpenWorktree();
  const selected = useFileParams().path;
  // a folder to expand and scroll to (from a breadcrumb); `n` re-triggers
  const reveal = useRevealStore((s) => s.target);
  const paths = useQuery(queries.paths(worktree));
  const changes = useQuery(queries.changes(worktree));
  const actions = useExplorerActions(worktree, changes.data);
  const fileCount = useMemo(() => {
    const list = paths.data?.paths;
    if (!list) return undefined;
    let count = 0;
    for (let i = 0; i < list.length; i++) if (!list[i].endsWith("/")) count++;
    return count;
  }, [paths.data]);
  const [collapse, setCollapse] = useState(0);
  const collapseAll = () => setCollapse((n) => n + 1);
  const [create, setCreate] = useState<{ kind: "file" | "dir"; n: number } | null>(null);
  const newEntry = (kind: "file" | "dir") => setCreate((c) => ({ kind, n: (c?.n ?? 0) + 1 }));
  const triggerReveal = useRevealStore((s) => s.reveal);
  const locateActive = () => selected && triggerReveal(selected);
  const autoReveal = usePreferences((s) => s.autoRevealTree);
  const toggleAutoReveal = usePreferences((s) => s.toggleAutoRevealTree);
  return {
    worktree,
    selected,
    reveal,
    paths,
    changes: changes.data,
    actions,
    fileCount,
    collapse,
    collapseAll,
    locateActive,
    autoReveal,
    toggleAutoReveal,
    create,
    newEntry,
  };
}

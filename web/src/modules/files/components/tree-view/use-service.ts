import { type FileTreeBatchOperation, preparePresortedFileTreeInput } from "@pierre/trees";
import { useFileTree } from "@pierre/trees/react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";

import { usePreferences } from "@/lib/state/preferences";

import { useFileOps } from "../../file-ops";
import { clean } from "../explorer-menu/libs";
import { ancestors, parentDir, toGitStatus } from "./libs";
import type { Props } from "./types";

const expandedByWorktree = new Map<string, string[]>();

export function useService({ worktree, list, changes, selected, reveal, collapse, create, actions }: Props) {
  const actionsRef = useRef(actions);
  const ops = useFileOps(worktree);
  const opsRef = useRef(ops);
  /** Our element around the tree (the tree draws in its own shadow root inside). */
  const wrapper = useRef<HTMLDivElement | null>(null);
  /** The placeholder row of a file or folder being named, before it exists. */
  const pending = useRef<{ path: string; kind: "file" | "dir" } | null>(null);
  const listRef = useRef(list);
  const modelRef = useRef<ReturnType<typeof useFileTree>["model"] | null>(null);
  /** True while we change the tree's selection ourselves: not a user click. */
  const syncing = useRef(false);
  const selectedRef = useRef(selected);

  // Options are read once by `useFileTree` on mount; store the initial prepared
  // input in a ref and clear it right after mount so a 300k-path structure is
  // not pinned in React state for the lifetime of the tree.
  const initialRef = useRef<{
    preparedInput: ReturnType<typeof preparePresortedFileTreeInput>;
    initialSelectedPaths: string[];
    initialExpandedPaths: string[];
    gitStatus: ReturnType<typeof toGitStatus>;
  } | null>(null);
  const mountedRef = useRef(false);
  if (!mountedRef.current && initialRef.current === null) {
    const saved = expandedByWorktree.get(worktree) ?? [];
    const mergedExpanded = Array.from(new Set([...saved, ...ancestors(selected)]));
    initialRef.current = {
      // the app already sorted in trees' order: skip the client-side sort
      preparedInput: preparePresortedFileTreeInput(list.paths),
      initialSelectedPaths: selected ? [selected] : [],
      initialExpandedPaths: mergedExpanded,
      gitStatus: toGitStatus(changes),
    };
  }
  useEffect(() => {
    mountedRef.current = true;
    initialRef.current = null;
  }, []);

  const { model } = useFileTree({
    ...(initialRef.current ?? { paths: [] }),
    search: true,
    fileTreeSearchMode: "hide-non-matches",
    // VS Code-like: coloured file icons, compact folders, sticky folder rows
    icons: { set: "complete", colored: true },
    flattenEmptyDirectories: true,
    density: "compact",
    stickyFolders: true,
    composition: { contextMenu: { enabled: true, triggerMode: "right-click" } },
    labels: { searchPlaceholder: "按名称过滤", renameItem: (name) => `重命名 ${name}` },
    // F2 or the menu: rename in place; a new file or folder is named the same way
    renaming: {
      onRename: ({ sourcePath, destinationPath, isFolder }) => {
        const from = clean(sourcePath);
        const to = clean(destinationPath);
        const slash = isFolder ? "/" : "";
        const p = pending.current;
        // the tree shows the new name at once; put the row back if the disk says no
        if (p && p.path === from) {
          pending.current = null;
          void opsRef.current.create(to, p.kind).then((ok) => {
            if (!ok) modelRef.current?.remove(to + slash, { recursive: true });
          });
          return;
        }
        void opsRef.current.rename(from, to).then((ok) => {
          if (!ok) modelRef.current?.move(to + slash, from + slash);
        });
      },
      onError: (error) => {
        const p = pending.current;
        if (p) {
          pending.current = null;
          modelRef.current?.remove(p.kind === "dir" ? `${p.path}/` : p.path, { recursive: true });
        }
        toast.error(error);
      },
    },
    onSelectionChange: (selectedPaths) => {
      if (syncing.current) return;
      // the newest selection is last; never re-open what is already shown
      const p = selectedPaths[selectedPaths.length - 1];
      if (!p || p === selectedRef.current) return; // echo of what is already open
      // the placeholder of a new file being named (renaming selects it): nothing on disk yet
      if (clean(p) === pending.current?.path) return;
      if (modelRef.current?.getItem(p)?.isDirectory() === false) actionsRef.current.open(p);
    },
  });
  useLayoutEffect(() => {
    actionsRef.current = actions;
    opsRef.current = ops;
    listRef.current = list;
    selectedRef.current = selected;
    modelRef.current = model;
  }, [actions, ops, list, selected, model]);

  // Clear pending placeholder metadata whenever the tree removes it (e.g. Escape/blur cancel).
  useEffect(() => {
    return model.onMutation("remove", (event) => {
      const p = pending.current;
      if (!p) return;
      const target = p.kind === "dir" ? `${p.path}/` : p.path;
      if (event.path === target || clean(event.path) === p.path) {
        pending.current = null;
      }
    });
  }, [model]);

  // Agent created / deleted files: apply the difference instead of rebuilding.
  // What the tree already shows is left alone: our own renames and new files
  // are in it before the path list catches up.
  // Keep only the array reference (`lastPaths`) instead of a permanent Set of
  // every path; build temporary Sets only when the list actually changes.
  const lastPaths = useRef(list.paths);
  useEffect(() => {
    if (list.paths === lastPaths.current) return;
    const prevPaths = lastPaths.current;
    lastPaths.current = list.paths;
    // Build only one Set (and delete matched paths in place) to halve peak transient memory on huge trees.
    const addedSet = new Set(list.paths);
    const removed: string[] = [];
    for (let i = 0; i < prevPaths.length; i++) {
      const p = prevPaths[i];
      if (!addedSet.delete(p)) removed.push(p);
    }
    if (addedSet.size === 0 && removed.length === 0) return;
    const addedDirs = new Set<string>();
    for (const a of addedSet) for (const d of ancestors(a)) addedDirs.add(`${d}/`);
    const ops: FileTreeBatchOperation[] = [];
    for (const p of removed) {
      if (!model.getItem(p)) continue;
      // an empty folder (`dir/`) that only got contents stays
      if (p.endsWith("/") && addedDirs.has(p)) continue;
      ops.push({ type: "remove", path: p, recursive: true });
    }
    for (const p of addedSet) if (!model.getItem(p)) ops.push({ type: "add", path: p });
    if (ops.length) model.batch(ops);
  }, [list, model]);

  useEffect(() => {
    model.setGitStatus(toGitStatus(changes));
  }, [changes, model]);

  const autoReveal = usePreferences((s) => s.autoRevealTree);
  // Selection made elsewhere (tabs, changes list, search, jumps): mirror it
  // here as the *only* selected row, without reporting it back as a click.
  useEffect(() => {
    if (!autoReveal) return;
    const current = model.getSelectedPaths();
    if (!selected) return;
    if (current.length === 1 && current[0] === selected) return;
    const item = model.getItem(selected);
    syncing.current = true;
    try {
      for (const p of current) if (p !== selected) model.getItem(p)?.deselect();
      if (!item) return;
      for (const dir of ancestors(selected)) {
        const d = model.getItem(dir);
        if (d && "expand" in d) d.expand();
      }
      if (!item.isSelected()) item.select();
      model.scrollToPath(selected, { offset: "center" });
    } finally {
      // selection events may be delivered after this tick
      queueMicrotask(() => {
        syncing.current = false;
      });
    }
  }, [selected, model, autoReveal]);

  useEffect(() => {
    if (!reveal) return;
    const item = model.getItem(reveal.dir);
    for (const dir of ancestors(reveal.dir)) {
      const d = model.getItem(dir);
      if (d && "expand" in d) d.expand();
    }
    if (item && "expand" in item) item.expand();
    if (item && !item.isDirectory() && !item.isSelected()) {
      syncing.current = true;
      try {
        for (const p of model.getSelectedPaths()) if (p !== reveal.dir) model.getItem(p)?.deselect();
        item.select();
      } finally {
        queueMicrotask(() => {
          syncing.current = false;
        });
      }
    }
    model.scrollToPath(reveal.dir, { offset: "center", focus: true });
  }, [reveal, model]);

  // Preserve expanded directories across `/` <-> `/changes` / `/search` / `/git` route switches (O(N), bounded)
  useEffect(() => {
    return () => {
      const m = modelRef.current;
      if (!m) return;
      const expanded: string[] = [];
      const seen = new Set<string>();
      const checkDir = (dir: string) => {
        if (!dir || seen.has(dir) || expanded.length >= 500) return;
        seen.add(dir);
        const item = m.getItem(dir);
        if (item && "isExpanded" in item && typeof item.isExpanded === "function" && item.isExpanded()) {
          expanded.push(dir);
        }
      };
      for (const p of listRef.current.paths) {
        if (p.endsWith("/")) checkDir(clean(p));
        else for (const dir of ancestors(p)) checkDir(dir);
        if (expanded.length >= 500) break;
      }
      expandedByWorktree.set(worktree, expanded);
    };
  }, [worktree]);

  // "Collapse All" (VS Code explorer title action): rebuild with nothing expanded.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on the click (the counter), not when the changes update
  useEffect(() => {
    if (!collapse) return;
    expandedByWorktree.delete(worktree);
    syncing.current = true;
    model.resetPaths({ preparedInput: preparePresortedFileTreeInput(listRef.current.paths), initialExpandedPaths: [] });
    model.setGitStatus(toGitStatus(changes));
    queueMicrotask(() => {
      syncing.current = false;
    });
  }, [collapse, model]);

  /** A placeholder row in `dir` named in place; the file or folder is made when the name is entered. */
  const startNew = (dir: string, kind: "file" | "dir") => {
    const base = kind === "dir" ? "新建文件夹" : "新文件";
    const at = (name: string) => (dir ? `${dir}/${name}` : name);
    let name = base;
    for (let i = 2; model.getItem(at(name)); i++) name = `${base} ${i}`;
    const path = at(name);
    for (const d of [...ancestors(path)]) {
      const item = model.getItem(d);
      if (item && "expand" in item) item.expand();
    }
    model.add(kind === "dir" ? `${path}/` : path);
    pending.current = { path, kind };
    if (!model.startRenaming(path, { removeIfCanceled: true })) {
      model.remove(kind === "dir" ? `${path}/` : path, { recursive: true });
      pending.current = null;
      return;
    }
    // start from an empty name (VS Code): entering nothing cancels. The
    // input draws a moment later, inside the tree's shadow root. Timers, not
    // animation frames: WebKit runs none while the window is covered.
    let tries = 0;
    const clearName = () => {
      const host = wrapper.current?.querySelector("file-tree-container");
      const input = host?.shadowRoot?.querySelector<HTMLInputElement>("[data-item-rename-input]");
      if (!input) {
        if (++tries < 30) setTimeout(clearName, 16);
        return;
      }
      // already typed over: leave it
      if (input.value !== name) return;
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setTimeout(clearName, 16);
  };

  /** The folder a new file goes in: the focused folder, else the open file's. */
  const targetDir = () => {
    const focused = model.getFocusedPath();
    if (focused) return focused.endsWith("/") ? clean(focused) : parentDir(focused);
    return selectedRef.current ? parentDir(selectedRef.current) : "";
  };

  // the side bar's "new file" / "new folder" buttons; `n` re-triggers
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on the click (the counter)
  useEffect(() => {
    if (create) startNew(targetDir(), create.kind);
  }, [create?.n]);

  /** The menu acts on the selection when the clicked row is part of it. */
  const withSelection = (path: string) => {
    const selection = model.getSelectedPaths().map(clean);
    return selection.includes(path) ? selection : [path];
  };

  const edits = {
    newFile: (dir: string) => startNew(dir, "file"),
    newFolder: (dir: string) => startNew(dir, "dir"),
    rename: (path: string) => void model.startRenaming(path),
    trash: (path: string) => void opsRef.current.trash(withSelection(path)),
  };

  // ⌘⌫ (macOS) or Delete (non-macOS) moves the selection to the trash (not while typing a name or filter)
  const onKeyDown = (e: KeyboardEvent) => {
    const isMac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
    const isTrash = isMac ? e.metaKey && e.key === "Backspace" : e.key === "Delete";
    if (!isTrash) return;
    if (e.nativeEvent.composedPath()[0] instanceof HTMLInputElement) return;
    const paths = model.getSelectedPaths().map(clean);
    if (!paths.length) return;
    e.preventDefault();
    void opsRef.current.trash(paths);
  };

  const changedPaths = new Set((changes ?? []).map((c) => c.path));

  const onDoubleClick = () => {
    const p = selectedRef.current;
    if (p) actionsRef.current.pin(p);
  };

  return { model, wrapper, changedPaths, actionsRef, onDoubleClick, onKeyDown, edits };
}

import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type SearchResult } from "@/api";
import { hasModalDialog } from "@/lib/dialog";
import { useEditor } from "@/lib/editor-links";
import { useRevealInExplorer } from "@/modules/files/navigation";
import { useShowFileHistory } from "@/modules/git/navigation";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { updateSearch } from "../../search-store";
import { FILE_ROW, MATCH_ROW } from "./constants";
import type { ResultRow } from "./types";

export function useService(data: SearchResult, onOpen: (path: string, line: number) => void) {
  const worktree = useOpenWorktree();
  const git = useIsGit();
  const editor = useEditor();
  const revealTree = useRevealInExplorer();
  const showFileHistory = useShowFileHistory();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const rows = useMemo(() => {
    const out: ResultRow[] = [];
    for (const file of data.files) {
      const open = !collapsed.has(file.path);
      out.push({ kind: "file", key: file.path, file, open });
      if (open)
        for (const match of file.matches)
          out.push({ kind: "match", key: `${file.path}:${match.line}`, path: file.path, match });
    }
    return out;
  }, [data, collapsed]);

  // Flat list of every match across all files for F4 / Shift+F4 stepping
  const allMatches = useMemo(
    () =>
      data.files.flatMap((file) =>
        file.matches.map((match) => ({ key: `${file.path}:${match.line}`, path: file.path, line: match.line })),
      ),
    [data],
  );

  const toggle = (path: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const allCollapsed = data.files.length > 0 && collapsed.size >= data.files.length;
  const toggleAll = () => setCollapsed(allCollapsed ? new Set() : new Set(data.files.map((f) => f.path)));

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i].kind === "file" ? FILE_ROW : MATCH_ROW),
    getItemKey: (i) => rows[i].key,
    overscan: 16,
  });

  const openMatch = useCallback(
    (path: string, line: number) => {
      setActiveKey(`${path}:${line}`);
      onOpen(path, line);
    },
    [onOpen],
  );

  const stepMatch = useCallback(
    (dir: 1 | -1) => {
      if (allMatches.length === 0) return;
      const cur = activeKey ? allMatches.findIndex((m) => m.key === activeKey) : -1;
      const nextIdx =
        cur < 0 ? (dir === 1 ? 0 : allMatches.length - 1) : (cur + dir + allMatches.length) % allMatches.length;
      const hit = allMatches[nextIdx];
      // Expand the target file if it was collapsed
      setCollapsed((c) => {
        if (!c.has(hit.path)) return c;
        const n = new Set(c);
        n.delete(hit.path);
        return n;
      });
      openMatch(hit.path, hit.line);
    },
    [allMatches, activeKey, openMatch],
  );

  // Scroll the active match into view whenever rows update or activeKey changes
  const activeRowIdx = activeKey ? rows.findIndex((r) => r.kind === "match" && r.key === activeKey) : -1;
  useEffect(() => {
    if (activeRowIdx >= 0) virtual.scrollToIndex(activeRowIdx, { align: "auto" });
  }, [activeRowIdx, virtual]);

  // VS Code F4 / Shift+F4: step to next / previous search result
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F4" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (hasModalDialog()) return;
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepMatch]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(label))
      .catch((e) => toast.error("复制失败", { description: e instanceof Error ? e.message : String(e) }));
  };
  const revealFinder = (relPath: string) => {
    api.reveal(worktree, relPath).catch((e) => toast.error("无法在 Finder 中显示", { description: e.message }));
  };
  const searchInDir = (relPath: string) => {
    const slash = relPath.lastIndexOf("/");
    updateSearch(worktree, { dir: slash > 0 ? relPath.slice(0, slash) : null });
  };

  return {
    worktree,
    git,
    editor,
    revealTree,
    showFileHistory,
    copyText,
    revealFinder,
    searchInDir,
    rows,
    activeKey,
    openMatch,
    toggle,
    allCollapsed,
    toggleAll,
    scroller,
    totalSize: virtual.getTotalSize(),
    items: virtual.getVirtualItems(),
  };
}

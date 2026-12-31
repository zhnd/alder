import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { api, type SearchResult } from "@/api";
import { hasModalDialog } from "@/lib/dialog";
import { useEditor } from "@/lib/editor-links";
import { useDefinitionStore } from "@/modules/files/definition";
import { useFileParams, useRevealInExplorer } from "@/modules/files/navigation";
import { useShowFileHistory } from "@/modules/git/navigation";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import {
  focusSearch,
  readResultsSnapshot,
  saveResultsSnapshot,
  updateSearch,
  useResultsFocus,
} from "../../search-store";
import { FILE_ROW, MATCH_ROW } from "./constants";
import type { ResultRow } from "./types";

export function useService(snapshotKey: string, data: SearchResult, onOpen: (path: string, line: number) => void) {
  const worktree = useOpenWorktree();
  const git = useIsGit();
  const editor = useEditor();
  const revealTree = useRevealInExplorer();
  const showFileHistory = useShowFileHistory();
  const sideBarCollapsed = useSideBar((s) => s.collapsed);
  const referencesOpen = useDefinitionStore((s) => s.references !== null);
  const f4Owner = useDefinitionStore((s) => s.f4Owner);
  const claimF4 = useDefinitionStore((s) => s.claimF4);
  const fileParams = useFileParams();

  const initialSnap = useRef(readResultsSnapshot(snapshotKey));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(initialSnap.current?.collapsed ?? []));
  const [activeKey, setActiveKey] = useState<string | null>(() => initialSnap.current?.activeKey ?? null);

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

  // Flat list of every match across all files for F4 / Shift+F4 & keyboard stepping
  const allMatches = useMemo(
    () =>
      data.files.flatMap((file) =>
        file.matches.map((match) => ({ key: `${file.path}:${match.line}`, path: file.path, line: match.line })),
      ),
    [data],
  );

  // Sync activeKey with editor navigation when user opens a matching path:line (or clear when navigating elsewhere)
  const editorLineKey = fileParams.path && fileParams.lines ? `${fileParams.path}:${fileParams.lines.start}` : null;
  const [syncedEditorKey, setSyncedEditorKey] = useState<string | null>(editorLineKey);
  if (syncedEditorKey !== editorLineKey) {
    setSyncedEditorKey(editorLineKey);
    if (editorLineKey && allMatches.some((m) => m.key === editorLineKey)) {
      setActiveKey(editorLineKey);
    } else if (activeKey && fileParams.path && !activeKey.startsWith(`${fileParams.path}:`)) {
      setActiveKey(null);
    }
  }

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
  const listRef = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i].kind === "file" ? FILE_ROW : MATCH_ROW),
    getItemKey: (i) => rows[i].key,
    overscan: 16,
  });

  // Restore scrollTop on remount (switching `/` <-> `/search`) and persist snapshot on unmount
  useLayoutEffect(() => {
    const savedTop = initialSnap.current?.scrollTop ?? 0;
    if (savedTop > 0 && scroller.current) scroller.current.scrollTop = savedTop;
  }, []);

  const stateRef = useRef({ collapsed, activeKey });
  stateRef.current = { collapsed, activeKey };
  useEffect(() => {
    return () => {
      saveResultsSnapshot(snapshotKey, {
        collapsed: Array.from(stateRef.current.collapsed),
        activeKey: stateRef.current.activeKey,
        scrollTop: scroller.current?.scrollTop ?? 0,
      });
    };
  }, [snapshotKey]);

  const openMatch = useCallback(
    (path: string, line: number) => {
      claimF4("search");
      setActiveKey(`${path}:${line}`);
      onOpen(path, line);
    },
    [claimF4, onOpen],
  );

  const stepMatch = useCallback(
    (dir: 1 | -1) => {
      if (allMatches.length === 0) return;
      claimF4("search");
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
    [allMatches, activeKey, claimF4, openMatch],
  );

  // Handle focus handoff from QueryInput (ArrowDown / Enter)
  const resultsFocus = useResultsFocus((s) => s);
  const lastFocusN = useRef(resultsFocus.n);
  useEffect(() => {
    if (resultsFocus.n === lastFocusN.current) return;
    lastFocusN.current = resultsFocus.n;
    listRef.current?.focus();
    if (resultsFocus.openFirst && allMatches.length > 0) stepMatch(1);
  }, [resultsFocus, allMatches.length, stepMatch]);

  // Scroll the active match into view whenever rows update or activeKey changes
  const activeRowIdx = activeKey ? rows.findIndex((r) => r.kind === "match" && r.key === activeKey) : -1;
  useEffect(() => {
    if (activeRowIdx >= 0) virtual.scrollToIndex(activeRowIdx, { align: "auto" });
  }, [activeRowIdx, virtual]);

  // Coordinate F4/Shift+F4 with ReferencesPanel and sidebar collapse state
  const ownsF4 = !sideBarCollapsed && allMatches.length > 0 && (!referencesOpen || f4Owner === "search");

  useEffect(() => {
    if (!ownsF4) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F4" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (hasModalDialog()) return;
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ownsF4, stepMatch]);

  const onListKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        stepMatch(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        stepMatch(-1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const cur = activeKey ? allMatches.find((m) => m.key === activeKey) : null;
        if (!cur) return;
        e.preventDefault();
        setCollapsed((c) => {
          const n = new Set(c);
          if (e.key === "ArrowLeft") n.add(cur.path);
          else n.delete(cur.path);
          return n;
        });
      } else if (e.key === "Escape") {
        e.preventDefault();
        focusSearch();
      }
    },
    [stepMatch, activeKey, allMatches],
  );

  const activePosition = useMemo(() => {
    if (!activeKey || allMatches.length === 0) return null;
    const idx = allMatches.findIndex((m) => m.key === activeKey);
    return idx >= 0 ? idx + 1 : null;
  }, [activeKey, allMatches]);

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
    if (slash > 0) updateSearch(worktree, { dir: relPath.slice(0, slash) });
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
    activePosition,
    totalMatches: allMatches.length,
    ownsF4,
    openMatch,
    stepMatch,
    onListKeyDown,
    toggle,
    allCollapsed,
    toggleAll,
    scroller,
    listRef,
    totalSize: virtual.getTotalSize(),
    items: virtual.getVirtualItems(),
  };
}

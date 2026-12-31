import { useVirtualizer } from "@tanstack/react-virtual";
import { usePathname } from "next/navigation";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { hasModalDialog } from "@/lib/dialog";
import { useDebouncedInput } from "@/lib/use-debounced-input";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useDefinitionStore, useOpenGlobalReferences } from "../../definition";
import {
  buildReferenceSections,
  flattenReferenceRows,
  importHitCount,
  type MergedLineHit,
  SCOPE_LABEL,
} from "../../nav-libs";
import { useOpenFile } from "../../navigation";
import { FILE_ROW, LINE_ROW, MAX_WIDTH, MIN_WIDTH, SECTION_ROW } from "./constants";

export function useService() {
  const worktree = useOpenWorktree();
  const pathname = usePathname();
  const sideBarCollapsed = useSideBar((s) => s.collapsed);
  const panel = useDefinitionStore((s) => s.references);
  const width = useDefinitionStore((s) => s.panelWidth);
  const setWidth = useDefinitionStore((s) => s.setPanelWidth);
  const hideImports = useDefinitionStore((s) => s.hideImports);
  const toggleHideImports = useDefinitionStore((s) => s.toggleHideImports);
  const f4Owner = useDefinitionStore((s) => s.f4Owner);
  const claimF4 = useDefinitionStore((s) => s.claimF4);
  const close = useDefinitionStore((s) => s.closeReferences);
  const openFile = useOpenFile();
  const openGlobalReferences = useOpenGlobalReferences(worktree);

  // Clear stale references if the user switched to another worktree
  const staleWorktree = panel !== null && panel.worktree !== worktree;
  useEffect(() => {
    if (staleWorktree) close();
  }, [staleWorktree, close]);

  const activePanel = staleWorktree ? null : panel;
  const requestId = activePanel?.requestId ?? 0;

  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [originSeededFor, setOriginSeededFor] = useState(0);

  // Reset per-lookup view state whenever a fresh Find References request starts
  const [stateFor, setStateFor] = useState(requestId);
  if (stateFor !== requestId) {
    setStateFor(requestId);
    setQuery("");
    setCollapsed(new Set());
    setActiveKey(null);
    setOriginSeededFor(0);
  }

  const [filterText, setFilterText, flushFilter] = useDebouncedInput(query, setQuery, 120);

  // Drag-resizable drawer width (persisted in session store across close/reopen)
  const [resizing, setResizing] = useState(false);
  const onResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = width;
      setResizing(true);
      const onMove = (ev: PointerEvent) => {
        const next = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, startWidth + (startX - ev.clientX)));
        setWidth(next);
      };
      const onUp = () => {
        setResizing(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [width, setWidth],
  );

  const result = activePanel?.result ?? null;
  const loading = activePanel !== null && result === null;
  const hits = result?.hits ?? [];

  const importCount = useMemo(() => importHitCount(hits), [hits]);
  const sections = useMemo(() => buildReferenceSections(hits, { hideImports, query }), [hits, hideImports, query]);
  const flat = useMemo(() => flattenReferenceRows(sections, collapsed), [sections, collapsed]);
  const { rows, allLines, allFileKeys, uniqueFileCount, totalHits } = flat;

  // Pre-highlight the hit matching the triggering origin line as soon as results arrive
  if (activePanel && result && originSeededFor !== requestId && allLines.length > 0) {
    setOriginSeededFor(requestId);
    const match = allLines.find((h) => h.path === activePanel.origin.path && h.line === activePanel.origin.line);
    if (match) setActiveKey(match.key);
  }

  const allCollapsed = allFileKeys.length > 0 && allFileKeys.every((k) => collapsed.has(k));
  const toggleFile = useCallback((fileKey: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(fileKey)) next.delete(fileKey);
      else next.add(fileKey);
      return next;
    });
  }, []);
  const toggleAllFiles = useCallback(() => {
    setCollapsed(allCollapsed ? new Set() : new Set(allFileKeys));
  }, [allCollapsed, allFileKeys]);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => {
      const kind = rows[i]?.kind;
      if (kind === "section") return SECTION_ROW;
      if (kind === "file") return FILE_ROW;
      return LINE_ROW;
    },
    getItemKey: (i) => rows[i].key,
    overscan: 16,
  });

  // Clicking a hit opens it in the editor WITHOUT closing the panel
  const onOpenHit = useCallback(
    (hit: MergedLineHit) => {
      claimF4("references");
      setActiveKey(hit.key);
      openFile(hit.path, hit.line);
    },
    [claimF4, openFile],
  );

  const step = useCallback(
    (dir: 1 | -1) => {
      if (allLines.length === 0) return;
      claimF4("references");
      const cur = activeKey ? allLines.findIndex((h) => h.key === activeKey) : -1;
      const nextIdx = cur < 0 ? (dir === 1 ? 0 : allLines.length - 1) : (cur + dir + allLines.length) % allLines.length;
      const hit = allLines[nextIdx];
      setCollapsed((prev) => {
        if (!prev.has(hit.fileKey)) return prev;
        const next = new Set(prev);
        next.delete(hit.fileKey);
        return next;
      });
      onOpenHit(hit);
    },
    [allLines, activeKey, claimF4, onOpenHit],
  );

  // Keep active row visible in the virtual list
  const activeRowIdx = activeKey ? rows.findIndex((r) => r.kind === "line" && r.key === activeKey) : -1;
  useEffect(() => {
    if (activeRowIdx >= 0) virtual.scrollToIndex(activeRowIdx, { align: "auto" });
  }, [activeRowIdx, virtual]);

  // Own F4/Shift+F4 when not on `/search`, or when search sidebar is collapsed, or when user most recently interacted with References
  const ownsF4 =
    activePanel !== null &&
    allLines.length > 0 &&
    (pathname !== "/search" || sideBarCollapsed || f4Owner === "references");

  useEffect(() => {
    if (!ownsF4) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F4" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (hasModalDialog()) return;
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ownsF4, step]);

  const onListKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const cur = activeKey ? allLines.find((h) => h.key === activeKey) : null;
        if (!cur) return;
        e.preventDefault();
        setCollapsed((prev) => {
          const next = new Set(prev);
          if (e.key === "ArrowLeft") next.add(cur.fileKey);
          else next.delete(cur.fileKey);
          return next;
        });
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    },
    [step, activeKey, allLines, close],
  );

  const onFilterKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (filterText) flushFilter("");
        else close();
      } else if (e.key === "Enter") {
        e.preventDefault();
        flushFilter();
        if (allLines.length > 0) step(1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      }
    },
    [filterText, flushFilter, close, allLines.length, step],
  );

  const onOpenGlobalSearch = useCallback(() => {
    if (activePanel) openGlobalReferences(activePanel.name);
  }, [activePanel, openGlobalReferences]);

  const activePosition = useMemo(() => {
    if (!activeKey || allLines.length === 0) return null;
    const idx = allLines.findIndex((h) => h.key === activeKey);
    return idx >= 0 ? idx + 1 : null;
  }, [activeKey, allLines]);

  return {
    panel: activePanel,
    result,
    loading,
    scopeLabel: result ? SCOPE_LABEL[result.scope] : null,
    ownsF4,
    width,
    resizing,
    onResizeStart,
    filterText,
    filterQuery: query.trim(),
    setFilterText,
    clearFilter: () => flushFilter(""),
    hasFilter: query.trim().length > 0,
    hideImports,
    toggleHideImports,
    importCount,
    uniqueFileCount,
    totalHits,
    totalLines: allLines.length,
    activePosition,
    allCollapsed,
    canToggleAll: allFileKeys.length > 1,
    toggleFile,
    toggleAllFiles,
    rows,
    activeKey,
    onOpenHit,
    step,
    onListKeyDown,
    onFilterKeyDown,
    onOpenGlobalSearch,
    close,
    scroller,
    totalSize: virtual.getTotalSize(),
    items: virtual.getVirtualItems(),
  };
}

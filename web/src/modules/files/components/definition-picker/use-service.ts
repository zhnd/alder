import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useDefinitionStore, useFindReferences, useOpenGlobalReferences } from "../../definition";
import { computePopoverPosition } from "../../nav-libs";
import { useOpenFile } from "../../navigation";

const POPOVER_WIDTH = 500;
const POPOVER_MAX_HEIGHT = 340;

export function useService() {
  const worktree = useOpenWorktree();
  const rawPopup = useDefinitionStore((s) => s.definitions);
  const close = useDefinitionStore((s) => s.closeDefinitions);
  const openFile = useOpenFile();
  const findReferences = useFindReferences(worktree);
  const openGlobalReferences = useOpenGlobalReferences(worktree);

  const staleWorktree = rawPopup !== null && rawPopup.worktree !== worktree;
  useEffect(() => {
    if (staleWorktree) close();
  }, [staleWorktree, close]);
  const popup = staleWorktree ? null : rawPopup;

  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
  }));

  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const candidates = popup?.candidates ?? null;
  const count = candidates?.length ?? 0;

  // Reset active highlight whenever a new lookup opens
  const lookupKey = popup ? `${popup.name}:${popup.origin.path}:${popup.origin.line}:${popup.origin.col}` : "";
  const [active, setActive] = useState({ key: lookupKey, index: 0 });
  if (active.key !== lookupKey) setActive({ key: lookupKey, index: 0 });
  const activeIndex = count > 0 ? Math.min(active.index, count - 1) : 0;

  const setActiveIndex = useCallback((index: number) => setActive({ key: lookupKey, index }), [lookupKey]);

  const onSelect = useCallback(
    (path: string, line: number) => {
      close();
      openFile(path, line);
    },
    [close, openFile],
  );

  const onFindReferences = useCallback(() => {
    if (!popup) return;
    close();
    void findReferences(popup.origin);
  }, [popup, close, findReferences]);

  const onGlobalSearch = useCallback(() => {
    if (!popup) return;
    openGlobalReferences(popup.name);
  }, [popup, openGlobalReferences]);

  // Close on outside click or outside scroll/wheel so the popover never floats over scrolled code
  useEffect(() => {
    if (!popup) return;
    const isInside = (target: EventTarget | null) => target instanceof Node && !!popoverRef.current?.contains(target);
    const onPointerDown = (e: PointerEvent) => {
      if (!isInside(e.target)) close();
    };
    const onScrollOrWheel = (e: Event) => {
      if (!isInside(e.target)) close();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("wheel", onScrollOrWheel, { capture: true, passive: true });
    window.addEventListener("scroll", onScrollOrWheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("wheel", onScrollOrWheel, true);
      window.removeEventListener("scroll", onScrollOrWheel, true);
    };
  }, [popup, close]);

  // Keyboard navigation: ↑/↓ to move, Enter to jump (or find references when empty), Esc to dismiss
  useEffect(() => {
    if (!popup) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (!candidates) return;
      if (candidates.length === 0) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onFindReferences();
        }
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((activeIndex + 1) % candidates.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((activeIndex - 1 + candidates.length) % candidates.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const hit = candidates[activeIndex];
        if (hit) onSelect(hit.path, hit.line);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [popup, candidates, activeIndex, setActiveIndex, onSelect, onFindReferences, close]);

  // Keep active row scrolled into view during keyboard cycling
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const position = useMemo(
    () =>
      computePopoverPosition(popup?.origin.anchor, viewport, {
        width: POPOVER_WIDTH,
        height: POPOVER_MAX_HEIGHT,
      }),
    [popup?.origin.anchor, viewport],
  );

  return {
    popup,
    candidates,
    loading: popup !== null && candidates === null,
    activeIndex,
    setActiveIndex,
    position,
    popoverWidth: Math.min(POPOVER_WIDTH, Math.max(240, viewport.width - 24)),
    popoverRef,
    listRef,
    close,
    onSelect,
    onFindReferences,
    onGlobalSearch,
  };
}

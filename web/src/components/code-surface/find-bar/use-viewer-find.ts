import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { hasModalDialog, MODAL_DIALOG_SELECTOR } from "@/lib/dialog";

import { useFindStore } from "./find-store";
import {
  computeOverviewTicks,
  extractSelectionSeed,
  type FindOptions,
  type OverviewTick,
  pickInitialMatchIndex,
} from "./libs";

export type FindState = {
  open: boolean;
  focusSeq: number;
  options: FindOptions;
  history: readonly string[];
  inSelection: boolean;
  hasSelection: boolean;
  openSearch: (seed?: string) => void;
  setOpen: (open: boolean) => void;
  onChange: (next: FindOptions) => void;
  onCommitHistory: (query: string) => void;
  onToggleInSelection: () => void;
  onClose: () => void;
  /** Bumped on every explicit query/option edit or re-open so navigation re-anchors near viewport. */
  anchorSeq: number;
  bumpAnchor: () => void;
};

/**
 * Shared in-viewer find session state backed by `useFindStore` (query, toggles, MRU history),
 * with per-viewer open flag, `inSelection` scope, and automatic selection seeding on `⌘F`.
 */
export function useFindState(docKey: unknown, scrollEl: HTMLDivElement | null, hasSelection = false): FindState {
  const options = useFindStore((s) => s.options);
  const history = useFindStore((s) => s.history);
  const setOptions = useFindStore((s) => s.setOptions);
  const pushHistory = useFindStore((s) => s.pushHistory);

  const [open, setOpen] = useState(false);
  const [focusSeq, setFocusSeq] = useState(0);
  const [inSelection, setInSelection] = useState(false);
  const [anchorSeq, setAnchorSeq] = useState(0);

  // Reset per-document selection scope & re-anchor cursor (only when open) when switching files/diffs
  const [keyFor, setKeyFor] = useState(docKey);
  if (keyFor !== docKey) {
    setKeyFor(docKey);
    if (inSelection) setInSelection(false);
    if (open) setAnchorSeq((n) => n + 1);
  }

  // Turn off `inSelection` automatically if selection disappears
  if (inSelection && !hasSelection) {
    setInSelection(false);
  }

  const bumpAnchor = useCallback(() => setAnchorSeq((n) => n + 1), []);

  const openSearch = useCallback(
    (explicitSeed?: string) => {
      const seed = explicitSeed ?? extractSelectionSeed(scrollEl);
      if (seed) {
        const cur = useFindStore.getState().options;
        if (cur.query !== seed) {
          setOptions({ ...cur, query: seed });
          setAnchorSeq((n) => n + 1);
        }
        pushHistory(seed);
      }
      setOpen(true);
      setFocusSeq((n) => n + 1);
    },
    [scrollEl, setOptions, pushHistory],
  );

  const onChange = useCallback(
    (next: FindOptions) => {
      setOptions(next);
      setAnchorSeq((n) => n + 1);
    },
    [setOptions],
  );

  const onToggleInSelection = useCallback(() => {
    setInSelection((v) => !v);
    setAnchorSeq((n) => n + 1);
  }, []);

  const onClose = useCallback(() => {
    const q = useFindStore.getState().options.query;
    if (q) pushHistory(q);
    setOpen(false);
    setInSelection(false);
    scrollEl?.focus();
  }, [pushHistory, scrollEl]);

  return useMemo(
    () => ({
      open,
      focusSeq,
      options,
      history,
      inSelection,
      hasSelection,
      openSearch,
      setOpen,
      onChange,
      onCommitHistory: pushHistory,
      onToggleInSelection,
      onClose,
      anchorSeq,
      bumpAnchor,
    }),
    [
      open,
      focusSeq,
      options,
      history,
      inSelection,
      hasSelection,
      openSearch,
      onChange,
      pushHistory,
      onToggleInSelection,
      onClose,
      anchorSeq,
      bumpAnchor,
    ],
  );
}

type FindNavigationParams = {
  state: FindState;
  /** Row index (in the viewer's scrollable row space) for each match in order. */
  matchRows: readonly number[];
  /** Total scrollable rows (for Overview Ruler percentage mapping). */
  totalRows: number;
  scrollEl: HTMLDivElement | null;
  lineHeight: number;
  scrollToRow: (rowIndex: number, align?: "start" | "center" | "auto") => void;
};

export type FindNavigation = {
  matchCount: number;
  activeIndex: number;
  onStep: (delta: 1 | -1) => void;
  onJumpToMatch: (matchIndex: number) => void;
  overviewTicks: readonly OverviewTick[];
};

/**
 * Scroll active match horizontally into view if clipped on a long unwrapped line.
 * Uses a short timer (not rAF) so headless WebKit/E2E windows behave identically.
 */
function ensureCurrentMatchVisibleHorizontally(scrollEl: HTMLDivElement | null) {
  if (!scrollEl) return;
  const current = scrollEl.querySelector<HTMLElement>(".alder-search-current");
  if (!current) return;
  const scrollerRect = scrollEl.getBoundingClientRect();
  const matchRect = current.getBoundingClientRect();
  const leftMargin = 72; // leave room for line-number gutter
  const rightMargin = 48; // leave room for scrollbar / overview ruler
  if (matchRect.left < scrollerRect.left + leftMargin) {
    const delta = scrollerRect.left + leftMargin - matchRect.left;
    scrollEl.scrollLeft = Math.max(0, scrollEl.scrollLeft - delta);
  } else if (matchRect.right > scrollerRect.right - rightMargin) {
    const delta = matchRect.right - (scrollerRect.right - rightMargin);
    scrollEl.scrollLeft = scrollEl.scrollLeft + delta;
  }
}

/**
 * Manages active match cursor, viewport-anchored initial match selection,
 * vertical + horizontal scrolling, overview ruler ticks, and IDE find shortcuts
 * (`⌘G`/`⌘⇧G`, `F3`/`⇧F3`, `⌘E`, `Esc`).
 */
export function useFindNavigation({
  state,
  matchRows,
  totalRows,
  scrollEl,
  lineHeight,
  scrollToRow,
}: FindNavigationParams): FindNavigation {
  const { open, anchorSeq, setOpen, onCommitHistory, onClose, bumpAnchor } = state;
  const query = state.options.query;
  const matchCount = matchRows.length;
  const [activeIdx, setActiveIdx] = useState(0);
  const [scrollSeq, setScrollSeq] = useState(0);
  const pendingReopenStepRef = useRef<1 | -1 | null>(null);

  // Re-anchor to the first match at or below the current viewport whenever query/options/doc change
  const lastAnchorSeq = useRef(anchorSeq);
  const lastMatchRows = useRef(matchRows);
  useEffect(() => {
    const anchorChanged = lastAnchorSeq.current !== anchorSeq;
    const rowsChanged = lastMatchRows.current !== matchRows;
    lastAnchorSeq.current = anchorSeq;
    lastMatchRows.current = matchRows;
    if (!open || matchCount === 0) return;

    const pendingStep = pendingReopenStepRef.current;
    if (pendingStep !== null) {
      pendingReopenStepRef.current = null;
      const topRow = scrollEl && lineHeight > 0 ? Math.floor(scrollEl.scrollTop / lineHeight) : 0;
      const baseIdx = pickInitialMatchIndex(matchRows, topRow);
      const nextIdx = pendingStep === 1 ? baseIdx : (baseIdx - 1 + matchCount) % matchCount;
      setActiveIdx(nextIdx);
      setScrollSeq((n) => n + 1);
      return;
    }

    if (!anchorChanged && !rowsChanged) return;

    const topRow = scrollEl && lineHeight > 0 ? Math.floor(scrollEl.scrollTop / lineHeight) : 0;
    const nextIdx = pickInitialMatchIndex(matchRows, topRow);
    setActiveIdx(nextIdx);
    setScrollSeq((n) => n + 1);
  }, [open, anchorSeq, matchRows, matchCount, scrollEl, lineHeight]);

  const clampedIdx = matchCount > 0 ? ((activeIdx % matchCount) + matchCount) % matchCount : 0;
  const activeRow = matchCount > 0 ? matchRows[clampedIdx] : -1;

  // Keep latest scroll callback in a ref so manual scrolling (which updates blockWindow) never re-triggers match centering
  const scrollToRowRef = useRef(scrollToRow);
  scrollToRowRef.current = scrollToRow;

  // Scroll vertically to active match, then adjust horizontal scroll once painted
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrollSeq forces re-centering even when stepping wraps onto the same row
  useEffect(() => {
    if (!open || activeRow < 0) return;
    scrollToRowRef.current(activeRow, "center");
    const timer = window.setTimeout(() => ensureCurrentMatchVisibleHorizontally(scrollEl), 24);
    return () => window.clearTimeout(timer);
  }, [open, activeRow, scrollSeq, scrollEl]);

  const onStep = useCallback(
    (delta: 1 | -1) => {
      if (matchCount === 0) return;
      setActiveIdx((i) => ((((i % matchCount) + matchCount) % matchCount) + delta + matchCount) % matchCount);
      setScrollSeq((n) => n + 1);
    },
    [matchCount],
  );

  const onJumpToMatch = useCallback(
    (matchIndex: number) => {
      if (matchCount === 0) return;
      const target = Math.max(0, Math.min(matchCount - 1, matchIndex));
      setActiveIdx(target);
      setScrollSeq((n) => n + 1);
    },
    [matchCount],
  );

  // Viewer-level IDE find shortcuts: ⌘G / ⌘⇧G / F3 / ⇧F3 (find next/prev), ⌘E (use selection), Esc (close)
  useEffect(() => {
    if (!scrollEl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModalDialog() && !scrollEl.closest(MODAL_DIALOG_SELECTOR)) return;

      const target = e.target instanceof HTMLElement ? e.target : null;
      const inOurFindBar = !!target?.closest("[data-search-panel]") && scrollEl.parentElement?.contains(target);
      const inFormField =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // ⌘E: macOS / VS Code "Use Selection for Find"
      if (mod && !e.shiftKey && !e.altKey && key === "e" && !inFormField) {
        const seed = extractSelectionSeed(scrollEl);
        if (seed) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const cur = useFindStore.getState().options;
          useFindStore.getState().setOptions({ ...cur, query: seed });
          useFindStore.getState().pushHistory(seed);
          bumpAnchor();
        }
        return;
      }

      // ⌘G / ⌘⇧G or F3 / ⇧F3: step matches (skip unrelated inputs like CommentEditor's ⌘G)
      if ((e.key === "F3" && !mod && !e.altKey) || (mod && !e.altKey && key === "g")) {
        if (inFormField && !inOurFindBar) return;
        // Let FindBar's own keydown handle it when focus is inside our FindBar
        if (inOurFindBar) return;
        const delta: 1 | -1 = e.shiftKey ? -1 : 1;
        if (open) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (query) onCommitHistory(query);
          onStep(delta);
        } else if (query) {
          // Only reopen on the focused viewer when no other viewer's FindBar is currently open
          // (prevents two-column FluidDiff from opening duplicate FindBars simultaneously).
          const anyPanelOpen = !!document.querySelector("[data-search-panel]");
          const isFocused = scrollEl.contains(document.activeElement);
          if (!anyPanelOpen && isFocused) {
            e.preventDefault();
            e.stopImmediatePropagation();
            pendingReopenStepRef.current = delta;
            setOpen(true);
          }
        }
        return;
      }

      // Escape inside the viewer closes the open FindBar without closing outer dialogs
      if (e.key === "Escape" && open && !inFormField) {
        if (scrollEl.contains(target) || target === document.body) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [scrollEl, open, query, setOpen, onCommitHistory, onClose, bumpAnchor, onStep]);

  const overviewTicks = useMemo(
    () => (open && matchCount > 0 ? computeOverviewTicks(matchRows, clampedIdx, totalRows) : []),
    [open, matchRows, matchCount, clampedIdx, totalRows],
  );

  return {
    matchCount,
    activeIndex: clampedIdx,
    onStep,
    onJumpToMatch,
    overviewTicks,
  };
}

import { useQuery } from "@tanstack/react-query";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { api, keys } from "@/api";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { useOpenCommit } from "@/modules/git/navigation";

import {
  BLAME_CARD_WIDTH,
  BLAME_CROSSING_DELAY_MS,
  BLAME_GAP_EM,
  BLAME_HOVER_DELAY_MS,
  BLAME_LEAVE_GRACE_MS,
  BLAME_MIN_LEFT_PADDING,
  BLAME_MIN_WIDTH,
  BLAME_RIGHT_PADDING,
} from "./constants";
import {
  computeBlameOverlayLayout,
  computeHoverCardAlignOffset,
  findLastVisibleCharOffset,
  resolveBlameLine,
} from "./libs";
import type { ActiveBlameOverlay, BlameCharRect, LineBlameTarget, Props } from "./types";

/**
 * Measure the bounding box of the last visible character inside a code line element
 * (works across both Light-DOM `ViewportCode` and Shadow-DOM `EditableCodeView`).
 * Returns `null` for empty or whitespace-only lines.
 */
function measureLastVisibleChar(lineElement: HTMLElement): BlameCharRect | null {
  const stack: Node[] = [lineElement];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      const span = findLastVisibleCharOffset(node.nodeValue ?? "");
      if (span) {
        const range = document.createRange();
        range.setStart(node, span[0]);
        range.setEnd(node, span[1]);
        const rects = range.getClientRects();
        for (let i = rects.length - 1; i >= 0; i--) {
          const r = rects[i];
          if (r.height > 0) {
            return { right: r.right, top: r.top, height: r.height };
          }
        }
      }
      continue;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      stack.push(child);
    }
  }
  return null;
}

export function useService({
  handleRef,
  worktree,
  path,
  revision = null,
  scroller,
  host,
  wrap,
  editActive,
  onBlamePrevious,
  onHasIgnoreRevs,
}: Props) {
  const openCommit = useOpenCommit();
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const pointerXRef = useRef<number | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveBlameOverlay | null>(null);
  const [alignOffset, setAlignOffset] = useState(0);
  const timeFormat = usePreferences((s) => s.timeFormat);
  const blameIgnoreRevs = usePreferences((s) => s.blameIgnoreRevs);
  const codeFontSize = usePreferences((s) => s.codeFontSize);
  const lineHeight = useCodeLineHeight();
  const blameKey = `${worktree}\n${path}\n${revision ?? ""}`;

  const q = useQuery({
    queryKey: keys.blame(worktree, path, revision, blameIgnoreRevs),
    queryFn: () => api.blame(worktree, path, { revision, ignoreRevs: blameIgnoreRevs }),
    retry: false,
    staleTime: 60_000,
    enabled: wanted === blameKey,
  });

  useEffect(() => {
    if (q.data) onHasIgnoreRevs?.(q.data.has_ignore_revs);
  }, [q.data, onHasIgnoreRevs]);

  /** Line currently promoted to the visible blame overlay. */
  const activeLineRef = useRef<LineBlameTarget | null>(null);
  /** Latest line the pointer entered on the code surface (may still be debouncing). */
  const pendingLineRef = useRef<LineBlameTarget | null>(null);
  const overLabelRef = useRef(false);
  const overCardRef = useRef(false);
  const cardOpenRef = useRef(false);
  const enterTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  const cancelEnterTimer = useCallback(() => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
  }, []);

  const cancelLeaveTimer = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const clearOverlay = useCallback(() => {
    activeLineRef.current = null;
    overLabelRef.current = false;
    overCardRef.current = false;
    cardOpenRef.current = false;
    setActive(null);
  }, []);

  const hideAll = useCallback(() => {
    cancelEnterTimer();
    cancelLeaveTimer();
    pendingLineRef.current = null;
    clearOverlay();
  }, [cancelEnterTimer, cancelLeaveTimer, clearOverlay]);

  /**
   * Schedule hiding the current overlay once the pointer is neither over the label,
   * nor over the HoverCard, nor waiting on a newly entered code line.
   * Crucially, this NEVER cancels an in-flight `enterTimerRef` for a new line.
   */
  const scheduleOverlayDismiss = useCallback(() => {
    cancelLeaveTimer();
    if (!activeLineRef.current) return;
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      if (!overLabelRef.current && !overCardRef.current && pendingLineRef.current === null) {
        clearOverlay();
      }
    }, BLAME_LEAVE_GRACE_MS);
  }, [cancelLeaveTimer, clearOverlay]);

  const paint = useCallback(() => {
    const target = activeLineRef.current;
    if (!target || !scroller || !host || !q.data) {
      setActive(null);
      return;
    }
    if (!target.lineElement.isConnected) {
      clearOverlay();
      return;
    }
    const resolved = resolveBlameLine(q.data, target.lineNumber, path, timeFormat);
    if (!resolved) {
      setActive(null);
      return;
    }

    const hostRect = host.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const lineRect = target.lineElement.getBoundingClientRect();
    const lastChar = measureLastVisibleChar(target.lineElement);
    const paddingLeft =
      lastChar === null ? Number.parseFloat(getComputedStyle(target.lineElement).paddingLeft) || 0 : 0;

    const layout = computeBlameOverlayLayout({
      host: hostRect,
      viewport: {
        left: scrollerRect.left,
        top: scrollerRect.top,
        width: scroller.clientWidth,
        height: scroller.clientHeight,
      },
      line: { left: lineRect.left, top: lineRect.top, paddingLeft },
      lastChar,
      lineHeight,
      gap: Math.round(codeFontSize * BLAME_GAP_EM),
      rightPadding: BLAME_RIGHT_PADDING,
      minWidth: BLAME_MIN_WIDTH,
      minLeftPadding: BLAME_MIN_LEFT_PADDING,
    });

    if (!layout) {
      setActive(null);
      return;
    }

    setActive({
      ...resolved,
      ...layout,
      lineNumber: target.lineNumber,
      lineHeight,
    });
  }, [q.data, path, timeFormat, scroller, host, lineHeight, codeFontSize, clearOverlay]);

  const paintRef = useRef(paint);
  useEffect(() => {
    paintRef.current = paint;
    if (activeLineRef.current) paint();
  }, [paint]);

  // Dismiss overlay immediately on scroll, pointer interaction, typing, or viewport resize
  useEffect(() => {
    if (!scroller) return;
    const dismiss = () => hideAll();
    scroller.addEventListener("scroll", dismiss, { passive: true });
    scroller.addEventListener("pointerdown", dismiss, { passive: true });
    scroller.addEventListener("keydown", dismiss, { passive: true });
    const ro = new ResizeObserver(dismiss);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", dismiss);
      scroller.removeEventListener("pointerdown", dismiss);
      scroller.removeEventListener("keydown", dismiss);
      ro.disconnect();
    };
  }, [scroller, hideAll]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset hover state when file, revision, or surface layout changes
  useEffect(() => {
    hideAll();
  }, [worktree, path, revision, wrap, editActive, hideAll]);

  useEffect(() => hideAll, [hideAll]);

  useImperativeHandle(
    handleRef,
    () => ({
      enter: (target) => {
        pendingLineRef.current = target;
        cancelLeaveTimer();

        // Pointer moved back onto the line whose blame is already displayed: keep it steady
        if (
          activeLineRef.current?.lineElement === target.lineElement &&
          activeLineRef.current.lineNumber === target.lineNumber
        ) {
          cancelEnterTimer();
          return;
        }

        cancelEnterTimer();
        // Keep an open HoverCard alive briefly in case the pointer is crossing an adjacent line into the card
        const cardAlive = cardOpenRef.current || overCardRef.current;
        if (!cardAlive) {
          clearOverlay();
        }
        const delay = cardAlive ? BLAME_CROSSING_DELAY_MS : BLAME_HOVER_DELAY_MS;
        enterTimerRef.current = window.setTimeout(() => {
          enterTimerRef.current = null;
          if (overCardRef.current || overLabelRef.current) return;
          if (pendingLineRef.current !== target) return;
          activeLineRef.current = target;
          cardOpenRef.current = false;
          setWanted((prev) => (prev === blameKey ? prev : blameKey));
          paintRef.current();
        }, delay);
      },
      leave: () => {
        pendingLineRef.current = null;
        cancelEnterTimer();
        scheduleOverlayDismiss();
      },
    }),
    [blameKey, cancelEnterTimer, cancelLeaveTimer, clearOverlay, scheduleOverlayDismiss],
  );

  const syncCardOffset = useCallback((clientX: number | null) => {
    const label = labelRef.current;
    if (!label || clientX === null) return;
    const rect = label.getBoundingClientRect();
    setAlignOffset(computeHoverCardAlignOffset(clientX, rect.left, rect.width, BLAME_CARD_WIDTH));
  }, []);

  const onOverlayEnter = useCallback(
    (e: ReactPointerEvent<HTMLSpanElement>) => {
      overLabelRef.current = true;
      pointerXRef.current = e.clientX;
      cancelEnterTimer();
      cancelLeaveTimer();
      if (!cardOpenRef.current) syncCardOffset(e.clientX);
    },
    [cancelEnterTimer, cancelLeaveTimer, syncCardOffset],
  );

  const onOverlayMove = useCallback((e: ReactPointerEvent<HTMLSpanElement>) => {
    pointerXRef.current = e.clientX;
  }, []);

  const onOverlayLeave = useCallback(() => {
    overLabelRef.current = false;
    scheduleOverlayDismiss();
  }, [scheduleOverlayDismiss]);

  const onCardEnter = useCallback(() => {
    overCardRef.current = true;
    cancelEnterTimer();
    cancelLeaveTimer();
  }, [cancelEnterTimer, cancelLeaveTimer]);

  const onCardLeave = useCallback(() => {
    overCardRef.current = false;
    scheduleOverlayDismiss();
  }, [scheduleOverlayDismiss]);

  const onCardOpenChange = useCallback(
    (open: boolean) => {
      cardOpenRef.current = open;
      if (open) {
        syncCardOffset(pointerXRef.current);
      } else if (!overLabelRef.current && !overCardRef.current) {
        scheduleOverlayDismiss();
      }
    },
    [scheduleOverlayDismiss, syncCardOffset],
  );

  const onOpenFileHistory = useCallback(() => {
    const commit = active?.commit;
    if (!commit) return;
    const lineNumber = active.lineNumber;
    hideAll();
    openCommit(commit.sha, commit.targetPath, { historyPath: path, line: lineNumber });
  }, [active, hideAll, openCommit, path]);

  const onLabelClick = useCallback(
    (e: ReactMouseEvent<HTMLSpanElement>) => {
      e.stopPropagation();
      if (active?.commit) onOpenFileHistory();
    },
    [active?.commit, onOpenFileHistory],
  );

  const onOpenFullCommit = useCallback(() => {
    const commit = active?.commit;
    if (!commit) return;
    hideAll();
    openCommit(commit.sha);
  }, [active, hideAll, openCommit]);

  const onStepPrevious = useCallback(() => {
    const commit = active?.commit;
    if (!commit?.prevSha || !onBlamePrevious) return;
    const target = commit.prevFilename || commit.targetPath;
    hideAll();
    onBlamePrevious(commit.prevSha, target, commit.summary);
  }, [active, hideAll, onBlamePrevious]);

  // Forward the first wheel tick to the code scroller and dismiss the overlay so scrolling never stalls
  const onOverlayWheel = useCallback(
    (e: ReactWheelEvent<HTMLElement>) => {
      hideAll();
      if (scroller && e.deltaMode === 0) {
        scroller.scrollBy({ top: e.deltaY, left: e.deltaX });
      }
    },
    [scroller, hideAll],
  );

  const interactive = !!active?.commit;

  return {
    labelRef,
    active,
    alignOffset,
    interactive,
    onOverlayEnter,
    onOverlayMove,
    onOverlayLeave,
    onCardEnter,
    onCardLeave,
    onCardOpenChange,
    onLabelClick,
    onOpenFileHistory,
    onOpenFullCommit,
    onStepPrevious: active?.commit?.prevSha && onBlamePrevious ? onStepPrevious : null,
    onOverlayWheel,
  };
}

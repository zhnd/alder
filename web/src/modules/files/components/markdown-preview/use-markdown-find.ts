import { useCallback, useEffect, useRef, useState } from "react";

import { useFindStore } from "@/components/code-surface/find-bar/find-store";
import { buildFindRegex, extractSelectionSeed, MAX_FIND_MATCHES } from "@/components/code-surface/find-bar/libs";
import { useFindState } from "@/components/code-surface/find-bar/use-viewer-find";
import { hasModalDialog, MODAL_DIALOG_SELECTOR } from "@/lib/dialog";

import { useFindShortcut } from "../../viewer";

const HL_ALL = "alder-md-find";
const HL_CURRENT = "alder-md-find-current";

export type FallbackHighlightRect = {
  top: number;
  left: number;
  width: number;
  height: number;
};

type CssHighlightRegistry = Map<string, unknown>;

function getHighlights(): CssHighlightRegistry | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  return (CSS as unknown as { highlights: CssHighlightRegistry }).highlights;
}

function makeHighlight(ranges: Range[]): unknown {
  const Ctor = (globalThis as unknown as { Highlight?: new (...args: Range[]) => unknown }).Highlight;
  return Ctor ? new Ctor(...ranges) : null;
}

/**
 * Zero-DOM-mutation in-page find for MarkdownPreview (`⌘F`):
 * - Uses WebKit's CSS Custom Highlight API (`CSS.highlights`) on Safari 17.2+ (macOS 14.2+).
 * - Falls back to lightweight positioned highlight boxes for the active match on Safari 16.4–17.1
 *   (macOS 12–13) so ReactMarkdown's DOM stays completely untouched and input focus is never stolen.
 */
export function useMarkdownFind(
  path: string,
  body: string,
  scrollEl: HTMLDivElement | null,
  articleEl: HTMLElement | null,
) {
  const find = useFindState(path, scrollEl, false);
  const { open, options, anchorSeq, setOpen, onCommitHistory, onClose, bumpAnchor } = find;
  const rangesRef = useRef<Range[]>([]);
  const [matchCount, setMatchCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [stepSeq, setStepSeq] = useState(0);
  const [invalidRegex, setInvalidRegex] = useState(false);
  const [regexError, setRegexError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [fallbackRects, setFallbackRects] = useState<FallbackHighlightRect[]>([]);

  const findHandle = useRef<{ openSearch: () => void }>(null);
  findHandle.current = { openSearch: () => find.openSearch() };
  useFindShortcut(findHandle, scrollEl);

  const paintAndScroll = useCallback(
    (idx: number, shouldScroll: boolean) => {
      const ranges = rangesRef.current;
      const hl = getHighlights();
      if (hl) {
        setFallbackRects([]);
        if (ranges.length === 0) {
          hl.delete(HL_ALL);
          hl.delete(HL_CURRENT);
        } else {
          const allObj = makeHighlight(ranges);
          const curRange = ranges[idx];
          const curObj = curRange ? makeHighlight([curRange]) : null;
          if (allObj) hl.set(HL_ALL, allObj);
          if (curObj) hl.set(HL_CURRENT, curObj);
        }
      } else if (scrollEl && ranges.length > 0 && ranges[idx]) {
        const boxRect = scrollEl.getBoundingClientRect();
        const rects = [...ranges[idx].getClientRects()]
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => ({
            top: r.top - boxRect.top + scrollEl.scrollTop,
            left: r.left - boxRect.left + scrollEl.scrollLeft,
            width: r.width,
            height: r.height,
          }));
        setFallbackRects(rects);
      } else {
        setFallbackRects([]);
      }

      if (!shouldScroll || !scrollEl || ranges.length === 0) return;
      const range = ranges[idx];
      if (!range) return;
      const rect = range.getBoundingClientRect();
      const boxRect = scrollEl.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0) return;
      const targetTop = scrollEl.scrollTop + rect.top - boxRect.top - scrollEl.clientHeight / 2 + rect.height / 2;
      scrollEl.scrollTop = Math.max(0, targetTop);
    },
    [scrollEl],
  );

  // Scan text nodes whenever query/options/body change while open
  // biome-ignore lint/correctness/useExhaustiveDependencies: body triggers rescan after ReactMarkdown commits new DOM
  useEffect(() => {
    const hl = getHighlights();
    if (!open || !options.query || !articleEl) {
      rangesRef.current = [];
      setMatchCount(0);
      setActiveIndex(0);
      setInvalidRegex(false);
      setRegexError(null);
      setTruncated(false);
      setFallbackRects([]);
      hl?.delete(HL_ALL);
      hl?.delete(HL_CURRENT);
      return;
    }

    const { regex, error } = buildFindRegex(options);
    if (!regex) {
      rangesRef.current = [];
      setMatchCount(0);
      setActiveIndex(0);
      setInvalidRegex(true);
      setRegexError(error);
      setTruncated(false);
      setFallbackRects([]);
      hl?.delete(HL_ALL);
      hl?.delete(HL_CURRENT);
      return;
    }

    setInvalidRegex(false);
    setRegexError(null);

    const ranges: Range[] = [];
    let isTruncated = false;
    const walker = document.createTreeWalker(articleEl, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue;
      if (!text) continue;
      regex.lastIndex = 0;
      for (;;) {
        const m = regex.exec(text);
        if (m === null) break;
        if (m[0].length === 0) {
          if (regex.lastIndex >= text.length) break;
          regex.lastIndex++;
          continue;
        }
        const r = document.createRange();
        r.setStart(node, m.index);
        r.setEnd(node, m.index + m[0].length);
        ranges.push(r);
        if (ranges.length >= MAX_FIND_MATCHES) {
          isTruncated = true;
          break;
        }
      }
      if (isTruncated) break;
    }

    rangesRef.current = ranges;
    setMatchCount(ranges.length);
    setTruncated(isTruncated);

    // Anchor to first match visible at or below the top of scrollEl
    let startIdx = 0;
    if (scrollEl && ranges.length > 0) {
      const boxTop = scrollEl.getBoundingClientRect().top;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges[i].getBoundingClientRect().top >= boxTop) {
          startIdx = i;
          break;
        }
      }
    }
    setActiveIndex(startIdx);
    setStepSeq((n) => n + 1);
  }, [open, options, anchorSeq, articleEl, scrollEl, body]);

  // Paint highlight and scroll to active match in an effect (never inside a setState updater)
  // biome-ignore lint/correctness/useExhaustiveDependencies: stepSeq triggers re-scroll when wrapping onto the same index
  useEffect(() => {
    if (!open || matchCount === 0) return;
    paintAndScroll(activeIndex, true);
  }, [open, matchCount, activeIndex, stepSeq, paintAndScroll]);

  // Cleanup highlights on unmount
  useEffect(() => {
    return () => {
      const hl = getHighlights();
      hl?.delete(HL_ALL);
      hl?.delete(HL_CURRENT);
    };
  }, []);

  const onStep = useCallback((delta: 1 | -1) => {
    const count = rangesRef.current.length;
    if (count === 0) return;
    setActiveIndex((prev) => (prev + delta + count) % count);
    setStepSeq((n) => n + 1);
  }, []);

  // Support ⌘G / ⌘⇧G / F3 / ⇧F3 / ⌘E / Esc while focus is in the preview
  const query = options.query;
  useEffect(() => {
    if (!scrollEl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModalDialog() && !scrollEl.closest(MODAL_DIALOG_SELECTOR)) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const inFormField =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inFormField) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && !e.altKey && key === "e") {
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
      if ((e.key === "F3" && !mod && !e.altKey) || (mod && !e.altKey && key === "g")) {
        if (open) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (query) onCommitHistory(query);
          onStep(e.shiftKey ? -1 : 1);
        } else if (
          query &&
          !document.querySelector("[data-search-panel]") &&
          scrollEl.contains(document.activeElement)
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setOpen(true);
        }
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [scrollEl, open, query, setOpen, onCommitHistory, onClose, bumpAnchor, onStep]);

  return {
    open,
    focusSeq: find.focusSeq,
    options,
    history: find.history,
    matchCount,
    activeIndex,
    invalidRegex,
    regexError,
    truncated,
    fallbackRects,
    onChange: find.onChange,
    onCommitHistory,
    onStep,
    onClose,
  };
}

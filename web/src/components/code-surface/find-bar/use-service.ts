import { type KeyboardEvent, useEffect, useRef } from "react";

import { formatFindShortcut } from "./libs";
import type { FindBarProps } from "./types";

export function useService({
  open,
  focusSeq,
  options,
  hasSelection,
  inSelection,
  onToggleInSelection,
  history = [],
  onCommitHistory,
  onChange,
  onStep,
  onClose,
}: FindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const historyIdxRef = useRef(-1);
  const draftRef = useRef("");

  useEffect(() => {
    if (!open || focusSeq === 0) return;
    historyIdxRef.current = -1;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [open, focusSeq]);

  const setQuery = (query: string) => {
    historyIdxRef.current = -1;
    onChange({ ...options, query });
  };

  const clear = () => {
    historyIdxRef.current = -1;
    onChange({ ...options, query: "" });
    inputRef.current?.focus();
  };

  const toggle = (key: "matchCase" | "wholeWord" | "regex") => {
    onChange({ ...options, [key]: !options[key] });
    inputRef.current?.focus();
  };

  const toggleSelection = () => {
    onToggleInSelection?.();
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    const mod = e.metaKey || e.ctrlKey;
    const isMac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
    const toggleMod = isMac ? e.altKey && e.metaKey && !e.ctrlKey && !e.shiftKey : e.altKey && !mod && !e.shiftKey;

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      // Also prevent native document-level Escape listeners (e.g. Radix Dialog in CommitView)
      e.nativeEvent.stopImmediatePropagation();
      onClose();
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (options.query) onCommitHistory?.(options.query);
      onStep(e.shiftKey ? -1 : 1);
      return;
    }

    if (e.key === "F3" || (mod && !e.altKey && e.key.toLowerCase() === "g")) {
      e.preventDefault();
      e.stopPropagation();
      if (options.query) onCommitHistory?.(options.query);
      onStep(e.shiftKey ? -1 : 1);
      return;
    }

    if (toggleMod) {
      if (e.code === "KeyC") {
        e.preventDefault();
        toggle("matchCase");
        return;
      }
      if (e.code === "KeyW") {
        e.preventDefault();
        toggle("wholeWord");
        return;
      }
      if (e.code === "KeyR") {
        e.preventDefault();
        toggle("regex");
        return;
      }
      if (e.code === "KeyL" && (hasSelection || inSelection) && onToggleInSelection) {
        e.preventDefault();
        onToggleInSelection();
        return;
      }
    }

    // Search history navigation (`↑` / `↓`, VS Code & WebStorm)
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !mod && !e.altKey && history.length > 0) {
      e.preventDefault();
      if (e.key === "ArrowUp") {
        if (historyIdxRef.current === -1) {
          draftRef.current = options.query;
          const startIdx = history[0] === options.query && history.length > 1 ? 1 : 0;
          historyIdxRef.current = startIdx;
        } else if (historyIdxRef.current < history.length - 1) {
          historyIdxRef.current += 1;
        }
        const entry = history[historyIdxRef.current];
        if (entry !== undefined) onChange({ ...options, query: entry });
      } else {
        if (historyIdxRef.current === -1) return;
        if (historyIdxRef.current > 0) {
          historyIdxRef.current -= 1;
          const entry = history[historyIdxRef.current];
          if (entry !== undefined) onChange({ ...options, query: entry });
        } else {
          historyIdxRef.current = -1;
          onChange({ ...options, query: draftRef.current });
        }
      }
    }
  };

  return {
    inputRef,
    onKeyDown,
    setQuery,
    clear,
    toggle,
    toggleSelection,
    shortcuts: {
      matchCase: formatFindShortcut("⌥⌘C"),
      wholeWord: formatFindShortcut("⌥⌘W"),
      regex: formatFindShortcut("⌥⌘R"),
      inSelection: formatFindShortcut("⌥⌘L"),
      prev: formatFindShortcut("⇧Enter"),
      next: "Enter",
      close: "Esc",
    },
  };
}

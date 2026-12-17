import { type KeyboardEvent, useEffect, useRef } from "react";

import type { FindBarProps } from "./types";

export function useService({ open, focusSeq, options, onChange, onStep, onClose }: FindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || focusSeq === 0) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [open, focusSeq]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      // Also prevent native document-level Escape listeners (e.g. Radix Dialog in CommitView)
      e.nativeEvent.stopImmediatePropagation();
      onClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      onStep(e.shiftKey ? -1 : 1);
    }
  };

  const toggle = (key: "matchCase" | "wholeWord" | "regex") => {
    onChange({ ...options, [key]: !options[key] });
  };

  return { inputRef, onKeyDown, toggle };
}

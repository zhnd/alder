import type { CodeViewHandle } from "@pierre/diffs/react";
import { type RefObject, useEffect } from "react";
import { hasModalDialog, MODAL_DIALOG_SELECTOR } from "@/lib/dialog";

export type ViewerHandle = CodeViewHandle<undefined, undefined>;

export type LineRange = { start: number; end: number };

export type SearchableHandle = { openSearch: () => void };

const OPEN_FIND_EVENT = "alder:open-find";

/** Programmatically open the active viewer's in-file find bar (e.g. from the Command Palette). */
export function openActiveFind() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_FIND_EVENT));
}

/**
 * ⌘F opens this viewer's find panel even when focus is elsewhere (the file
 * tree, the page). With a dialog open, only viewers inside it answer.
 */
export function useFindShortcut(handle: RefObject<SearchableHandle | null>, root: HTMLElement | null) {
  useEffect(() => {
    const trigger = () => {
      if (!root || !handle.current) return false;
      if (hasModalDialog() && !root.closest(MODAL_DIALOG_SELECTOR)) return false;
      handle.current.openSearch();
      return true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (trigger()) e.preventDefault();
    };
    const onEvent = () => {
      trigger();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_FIND_EVENT, onEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_FIND_EVENT, onEvent);
    };
  }, [handle, root]);
}

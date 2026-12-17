import type { CodeViewHandle } from "@pierre/diffs/react";
import { type RefObject, useEffect } from "react";
import { hasModalDialog, MODAL_DIALOG_SELECTOR } from "@/lib/dialog";

export type ViewerHandle = CodeViewHandle<undefined, undefined>;

export type LineRange = { start: number; end: number };

export type SearchableHandle = { openSearch: () => void };

/**
 * ⌘F opens this viewer's find panel even when focus is elsewhere (the file
 * tree, the page). With a dialog open, only viewers inside it answer.
 */
export function useFindShortcut(handle: RefObject<SearchableHandle | null>, root: HTMLElement | null) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (!root || !handle.current) return;
      if (hasModalDialog() && !root.closest(MODAL_DIALOG_SELECTOR)) return;
      e.preventDefault();
      handle.current.openSearch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handle, root]);
}

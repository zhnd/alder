"use client";

import { usePathname } from "next/navigation";
import { useCallback, useMemo } from "react";
import { create } from "zustand";

import { useLocationParam, useNavigate } from "@/lib/state/location";
import { useSideBar } from "@/modules/workbench/side-bar-store";

/**
 * The files view's location: `path` (the open file), `line` (`10` or `10-20`),
 * `diff=1` (its change against HEAD), `oldPath` (its name before a rename),
 * `source=1` (the source of a file that previews by default: Markdown, SVG).
 */
export function useFileParams() {
  const path = useLocationParam("path");
  const lineParam = useLocationParam("line");
  const oldPath = useLocationParam("oldPath");
  const diff = useLocationParam("diff") === "1";
  const source = useLocationParam("source") === "1";
  const lines = useMemo(() => {
    const [a, b] = (lineParam ?? "").split("-").map(Number);
    if (!Number.isInteger(a) || a < 1) return null;
    return { start: a, end: Number.isInteger(b) && b > a ? b : a };
  }, [lineParam]);
  return { path, lines, oldPath, diff, source };
}

/** A line range as the `line` parameter. */
export const lineParam = (r: { start: number; end: number } | null) =>
  r ? (r.end > r.start ? `${r.start}-${r.end}` : String(r.start)) : null;

/** What a file opening clears: the dialog and the other side of a diff. */
const CLOSE_DETAIL = { commit: null, detailPath: null, revision: null };

/** Where a file opens: the search view keeps its results beside the editor; anywhere else, the explorer. */
function useEditorRoute() {
  const pathname = usePathname();
  return pathname === "/search" ? "/search" : "/";
}

/** Open a file's source (at a line). */
export function useOpenFile() {
  const navigate = useNavigate();
  const route = useEditorRoute();
  return useCallback(
    (path: string, line: number | null = null) =>
      navigate(
        { path, line: line ? String(line) : null, oldPath: null, diff: null, source: null, ...CLOSE_DETAIL },
        route,
      ),
    [navigate, route],
  );
}

/** Open a changed file's diff against HEAD. */
export function useOpenDiff() {
  const navigate = useNavigate();
  const route = useEditorRoute();
  return useCallback(
    (path: string, oldPath: string | null = null) =>
      navigate({ path, oldPath, diff: "1", line: null, source: null, ...CLOSE_DETAIL }, route),
    [navigate, route],
  );
}

type RevealStore = {
  /** The folder to reveal in the explorer; `n` makes asking twice for the same folder count. */
  target: { dir: string; n: number } | null;
  reveal: (dir: string) => void;
};

/** "Show this folder in the explorer" (breadcrumbs), read by the file tree. */
export const useRevealStore = create<RevealStore>()((set, get) => ({
  target: null,
  reveal: (dir) => set({ target: { dir, n: (get().target?.n ?? 0) + 1 } }),
}));

/** Reveal a folder (or file) in the explorer, ensuring the sidebar is visible and switching to `/`. */
export function useRevealInExplorer() {
  const navigate = useNavigate();
  const reveal = useRevealStore((s) => s.reveal);
  const showSideBar = useSideBar((s) => s.show);
  return useCallback(
    (dir: string) => {
      showSideBar();
      reveal(dir);
      navigate({}, "/");
    },
    [navigate, reveal, showSideBar],
  );
}

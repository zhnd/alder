import { useQuery } from "@tanstack/react-query";
import { type SyntheticEvent, useState, type WheelEvent } from "react";

import { api, keys } from "@/api";
import { useTouches } from "@/modules/workbench/activity";

import type { Props } from "./types";

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export function useService({ worktree, path, kind }: Props) {
  // the same query as the source view: the size for the header and the text of a Markdown file
  const q = useQuery({
    queryKey: keys.file(worktree, path),
    queryFn: () => api.file(worktree, path),
  });
  // the URL changes only when the change stream says this file changed, not on every
  // refetch (a resync would reload the PDF viewer back to page 1)
  const touchedAt = useTouches(worktree).find((t) => t.path === path)?.at;
  const url = q.data ? api.rawUrl(worktree, path, { version: touchedAt }) : null;
  const markdown = kind === "markdown" && q.data?.kind === "text" ? q.data.content : null;

  // an image fits the pane, or zooms freely in steps (click toggles fit vs 100%, Ctrl/⌘+wheel zooms)
  const [fit, setFit] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // the URL that failed: a new version (the file was rewritten) tries again
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const onImageLoad = (e: SyntheticEvent<HTMLImageElement>) =>
    setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });

  const zoomIn = () => {
    setFit(false);
    setZoom((z) => ZOOM_STEPS.find((s) => s > z + 0.01) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  };
  const zoomOut = () => {
    setFit(false);
    setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z - 0.01) ?? ZOOM_STEPS[0]);
  };
  const toggleFit = () => {
    if (fit) {
      setFit(false);
      setZoom(1);
    } else {
      setFit(true);
    }
  };
  const onImageWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (e.deltaY < 0) zoomIn();
    else if (e.deltaY > 0) zoomOut();
  };

  return {
    q,
    url,
    markdown,
    fit,
    zoom,
    canZoomIn: fit || zoom < ZOOM_STEPS[ZOOM_STEPS.length - 1],
    canZoomOut: fit || zoom > ZOOM_STEPS[0],
    zoomIn,
    zoomOut,
    toggleFit,
    onImageWheel,
    size,
    broken: url !== null && brokenUrl === url,
    onImageLoad,
    onImageError: () => setBrokenUrl(url),
  };
}

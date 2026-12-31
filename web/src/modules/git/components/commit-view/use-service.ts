import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, type FileContent, keys } from "@/api";
import type { ViewportMultiDiffHandle } from "@/components/code-surface/viewport-multi-diff";
import { diffFiles, diffSignature } from "@/lib/diff-options";
import { layoutStorage, type Preferences, useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { DIFF_LAYOUTS, type DiffSource, useDiffStyle } from "@/modules/files/components/diff-viewer";
import { useOpenFile } from "@/modules/files/navigation";
import { useFindShortcut } from "@/modules/files/viewer";

import { NULL_OID } from "../../constants";
import { blobId, diffStats } from "../../libs";
import { useCloseDetail, useOpenCommit, useOpenRevision } from "../../navigation";
import { useFileView } from "../../use-file-view";
import type { Props } from "./types";

export function useService({ worktree, sha, focusPath, initialTree }: Props) {
  const handle = useRef<ViewportMultiDiffHandle | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [sidebarTab, setSidebarTab] = useState<"changed" | "tree">(initialTree ? "tree" : "changed");

  const openCommit = useOpenCommit();
  const onOpenCommit = (other: string) => openCommit(other);
  const onOpenRevision = useOpenRevision();
  const openFile = useOpenFile();
  const onOpenFile = (path: string) => openFile(path);
  const onClose = useCloseDetail();
  const wrap = usePreferences((s) => s.wrap);
  const toggleWrap = usePreferences((s) => s.toggleWrap);
  const detail = useQuery({
    queryKey: keys.commit(worktree, sha),
    queryFn: () => api.commit(worktree, sha),
  });
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const setPreference = usePreferences((s) => s.set);
  const toggleIgnoreWhitespace = () => setPreference("diffIgnoreWhitespace", !ignoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inlineMode = usePreferences((s) => s.diffInline);
  const indicators = usePreferences((s) => s.diffIndicators);
  const opts = { diffIgnoreWhitespace: ignoreWhitespace, diffContext: context };
  const signature = diffSignature(opts);

  const [style, setStyle] = useDiffStyle();
  const isFluid = style === "fluid";
  const onStyleChange = (v: string) => {
    if (!v) return;
    setStyle(v as Preferences["diffStyle"]);
  };

  // Only register ViewportMultiDiff's find shortcut when it is active; DiffViewer owns ⌘F in fluid mode.
  useFindShortcut(handle, isFluid ? null : scroller);

  const patch = useQuery({
    queryKey: keys.patch(worktree, sha, signature),
    queryFn: () => api.patch(worktree, sha, { ignoreWhitespace, context }),
    enabled: !isFluid,
  });

  const files = detail.data?.files ?? [];
  const [activeFile, setActiveFile] = useState<string | null>(focusPath ?? null);
  const selectedIndex = useMemo(() => {
    if (files.length === 0) return -1;
    if (activeFile) {
      const idx = files.findIndex((f) => f.path === activeFile);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [files, activeFile]);
  const selectedFile = selectedIndex >= 0 ? files[selectedIndex] : undefined;

  const fluidSource = useMemo((): DiffSource | undefined => {
    if (!selectedFile) return undefined;
    const f = selectedFile;
    const side = (oid: string) => (NULL_OID.test(oid) ? null : oid);
    return {
      queryKey: ["commitFileDiff", worktree, sha, f.path],
      load: () => api.blobDiff(worktree, f.path, f.old_path, { old: side(f.old_oid), new: side(f.new_oid) }),
      images: { old: blobId(f.old_oid), new: blobId(f.new_oid) },
    };
  }, [worktree, sha, selectedFile]);

  const stepFile = (d: 1 | -1) => {
    if (files.length === 0) return;
    const base = selectedIndex >= 0 ? selectedIndex : d === 1 ? -1 : files.length;
    const next = files[(base + d + files.length) % files.length];
    if (next) selectFile(next.path);
  };

  // Allow `[` / `]` and `⌥↑` / `⌥↓` to step across files in both Split/Unified and Fluid modes.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (files.length <= 1) return;
    const target = e.composedPath()[0] ?? e.target;
    const typing =
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null);
    if (typing) return;
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      stepFile(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return;
    if (e.key === "]") {
      e.preventDefault();
      stepFile(1);
    } else if (e.key === "[") {
      e.preventDefault();
      stepFile(-1);
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const parsedFiles = useMemo((): FileDiffMetadata[] => {
    if (isFluid || !patch.data) return [];
    return parsePatchFiles(patch.data.patch).flatMap((p) => p.files);
  }, [isFluid, patch.data]);

  // big commits: start collapsed so the dialog opens instantly
  const defaultCollapsed = parsedFiles.length > 30;

  // Focus the selected file (from file history or after switching out of fluid mode) once its diff exists.
  const scrollTarget = activeFile ?? focusPath;
  useEffect(() => {
    if (isFluid || !scrollTarget || !parsedFiles.some((f) => f.name === scrollTarget)) return;
    const raf = requestAnimationFrame(() => handle.current?.scrollToFile(scrollTarget));
    return () => cancelAnimationFrame(raf);
  }, [isFluid, scrollTarget, parsedFiles]);

  // Patch diffs only carry changed hunks. When the reader expands a collapsed region,
  // hydrate that file from its git blobs (`--full-index`).
  const onHydrateFile = useCallback(
    async (d: FileDiffMetadata): Promise<FileDiffMetadata | null> => {
      const oldOid = d.prevObjectId && !NULL_OID.test(d.prevObjectId) ? d.prevObjectId : null;
      const newOid = d.newObjectId && !NULL_OID.test(d.newObjectId) ? d.newObjectId : null;
      const res = await api.blobDiff(worktree, d.name, d.prevName ?? null, { old: oldOid, new: newOid });
      if (!res.changes) return null;
      const text = (c: FileContent | null) => (c?.kind === "text" ? c.content : "");
      return diffFiles(
        { name: d.prevName ?? d.name, contents: text(res.old) },
        { name: d.name, contents: text(res.new) },
        res.changes,
        { diffIgnoreWhitespace: ignoreWhitespace, diffContext: context },
      );
    },
    [worktree, ignoreWhitespace, context],
  );

  const [fileView, setFileView] = useFileView();
  const layout = useDefaultLayout({ id: "commit-dialog", storage: layoutStorage, onlySaveAfterUserInteractions: true });
  const filesPanel = useRef<PanelImperativeHandle | null>(null);
  const [filesCollapsed, setFilesCollapsed] = useState(false);
  const toggleFiles = () => {
    const p = filesPanel.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };
  const { add, del } = diffStats(files);

  const selectFile = (path: string) => {
    setActiveFile(path);
    if (!isFluid) {
      if (parsedFiles.some((f) => f.name === path)) {
        handle.current?.scrollToFile(path);
      } else {
        // File omitted from truncated multi-file patch or binary/image: open single-file diff directly
        openCommit(sha, path);
      }
    }
  };

  const lineHeight = useCodeLineHeight();
  return {
    inlineMode,
    indicators,
    lineHeight,
    handle,
    setScroller,
    onOpenCommit,
    onOpenRevision,
    onOpenFile,
    onClose,
    wrap,
    toggleWrap,
    ignoreWhitespace,
    toggleIgnoreWhitespace,
    detail,
    patch,
    style,
    isFluid,
    layouts: DIFF_LAYOUTS,
    onStyleChange,
    parsedFiles,
    defaultCollapsed,
    onHydrateFile,
    scrollToFile: selectFile,
    activeFile: isFluid ? (selectedFile?.path ?? null) : activeFile,
    selectedFile,
    selectedIndex,
    fileCount: files.length,
    fluidSource,
    stepFile,
    fileView,
    setFileView,
    sidebarTab,
    setSidebarTab,
    layout,
    filesPanel,
    filesCollapsed,
    setFilesCollapsed,
    toggleFiles,
    add,
    del,
  };
}

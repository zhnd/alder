import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs";
import { type CodeViewDiffItem, useWorkerPool } from "@pierre/diffs/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type PanelImperativeHandle, useDefaultLayout } from "react-resizable-panels";

import { api, keys } from "@/api";
import { diffSignature, diffVersion, lineDiffType } from "@/lib/diff-options";
import { useCodeThemeType } from "@/lib/highlight";
import { evictPrefixHighlights } from "@/lib/highlight-cache";
import { layoutStorage, type Preferences, useCodeLineHeight, usePreferences } from "@/lib/state/preferences";
import { DIFF_LAYOUTS, type DiffSource, useDiffStyle } from "@/modules/files/components/diff-viewer";
import { useOpenFile } from "@/modules/files/navigation";
import { useFindShortcut, type ViewerHandle } from "@/modules/files/viewer";

import { NULL_OID } from "../../constants";
import { blobId, diffStats } from "../../libs";
import { useCloseDetail, useOpenCommit, useOpenRevision } from "../../navigation";
import { useFileView } from "../../use-file-view";
import type { Props } from "./types";

export function useService({ worktree, sha, focusPath }: Props) {
  const handle = useRef<ViewerHandle | null>(null);
  const pool = useWorkerPool();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  // Drop cached patch diff ASTs as soon as the commit detail dialog closes or switches commits
  useEffect(() => {
    const prefix = `${worktree}:${sha}:`;
    return () => {
      evictPrefixHighlights(pool, prefix);
    };
  }, [pool, worktree, sha]);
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
  // the diff settings: git computes this patch, so it is asked for them
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const setPreference = usePreferences((s) => s.set);
  const toggleIgnoreWhitespace = () => setPreference("diffIgnoreWhitespace", !ignoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inline = lineDiffType(usePreferences((s) => s.diffInline));
  const indicators = usePreferences((s) => s.diffIndicators);
  const opts = { diffIgnoreWhitespace: ignoreWhitespace, diffContext: context };
  const signature = diffSignature(opts);
  // other diff options replace the shown files: CodeView keeps an item until its version changes
  const version = diffVersion(0, opts);

  // Same preference as every other diff: split, fluid (connected single-file view), or unified.
  const [style, setStyle] = useDiffStyle();
  const isFluid = style === "fluid";
  const onStyleChange = (v: string) => {
    if (!v) return;
    setStyle(v as Preferences["diffStyle"]);
  };

  // Only register CodeView's find shortcut when CodeView is active; DiffViewer owns ⌘F in fluid mode.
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
    if (selectedIndex < 0) return;
    const next = files[selectedIndex + d];
    if (next) setActiveFile(next.path);
  };

  // In fluid mode (single-file view), allow `[` / `]` and `⌥↑` / `⌥↓` to step across files in the commit.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isFluid || files.length <= 1) return;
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

  const items = useMemo((): CodeViewDiffItem[] => {
    if (isFluid || !patch.data) return [];
    const parsed = parsePatchFiles(patch.data.patch, { cacheKeyPrefix: `${worktree}:${sha}:${signature}` }).flatMap(
      (p) => p.files,
    );
    // big commits: start collapsed so the page opens instantly
    const collapse = parsed.length > 30;
    return parsed.map((fileDiff) => ({ id: fileDiff.name, type: "diff", fileDiff, collapsed: collapse, version }));
  }, [isFluid, patch.data, worktree, sha, signature, version]);

  // Focus the selected file (from file history or after switching out of fluid mode) once its diff exists.
  const scrollTarget = activeFile ?? focusPath;
  useEffect(() => {
    if (isFluid || !scrollTarget || !items.some((i) => i.id === scrollTarget)) return;
    const raf = requestAnimationFrame(() =>
      handle.current?.scrollTo({ type: "item", id: scrollTarget, align: "start" }),
    );
    return () => cancelAnimationFrame(raf);
  }, [isFluid, scrollTarget, items]);

  // Patch diffs only carry the changed hunks. When the reader expands a
  // collapsed region, load both full versions by blob id (--full-index).
  const loadDiffFiles = useMemo(() => {
    const text = async (oid: string | undefined) => {
      if (!oid || /^0+$/.test(oid)) return "";
      const c = await api.blob(worktree, oid);
      return c.kind === "text" ? c.content : "";
    };
    return async (d: FileDiffMetadata) => {
      const [oldText, newText] = await Promise.all([text(d.prevObjectId), text(d.newObjectId)]);
      return {
        oldFile: { name: d.prevName ?? d.name, contents: oldText, cacheKey: `${worktree}:blob:${d.prevObjectId}` },
        newFile: { name: d.name, contents: newText, cacheKey: `${worktree}:blob:${d.newObjectId}` },
      };
    };
  }, [worktree]);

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
      handle.current?.scrollTo({ type: "item", id: path, align: "start", behavior: "smooth" });
    }
  };

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    inline,
    indicators,
    lineHeight,
    themeType,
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
    items,
    loadDiffFiles,
    scrollToFile: selectFile,
    activeFile: isFluid ? (selectedFile?.path ?? null) : activeFile,
    selectedFile,
    selectedIndex,
    fileCount: files.length,
    fluidSource,
    stepFile,
    fileView,
    setFileView,
    layout,
    filesPanel,
    filesCollapsed,
    setFilesCollapsed,
    toggleFiles,
    add,
    del,
  };
}

import type { SelectedLineRange } from "@pierre/diffs";
import type { EditorChangeEvent, EditorType } from "@pierre/diffs/edit";
import type { CodeViewDiffItem } from "@pierre/diffs/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ApiError, api, type FileContent, keys } from "@/api";
import { hasModalDialog } from "@/lib/dialog";
import { diffFiles, diffSignature, lineDiffType } from "@/lib/diff-options";
import { useCodeThemeType } from "@/lib/highlight";
import { type Preferences, useCodeLineHeight, usePreferences } from "@/lib/state/preferences";

import { useFindReferences, useGoToDefinition } from "../../definition";
import { useDiffNav } from "../../diff-nav-store";
import { draftKey, useDraftStore, useIsDirty } from "../../draft-store";
import { previewKind, unrenderable } from "../../libs";
import { saveDraft } from "../../save";
import { useFindShortcut, type ViewerHandle } from "../../viewer";
import { changeStops, revertBlock } from "./libs";
import type { Props, Unchanged } from "./types";

type DiffEditEvent = EditorChangeEvent<EditorType, undefined, undefined>;

/** Two columns unless the reader chose unified; shared by every diff. */
export function useDiffStyle() {
  const style = usePreferences((s) => s.diffStyle);
  const set = usePreferences((s) => s.set);
  return [style, (v: Preferences["diffStyle"]) => set("diffStyle", v)] as const;
}

export function useService({ worktree, path, oldPath, source, dialog, comments, placeholder, editable }: Props) {
  const qc = useQueryClient();
  const handle = useRef<ViewerHandle | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  useFindShortcut(handle, scroller);
  const goToDefinition = useGoToDefinition(worktree);
  const findReferences = useFindReferences(worktree);
  const [style, setStyle] = useDiffStyle();
  const [editing, setEditing] = useState(false);
  const [editingFor, setEditingFor] = useState(`${worktree}\n${path}`);
  if (editingFor !== `${worktree}\n${path}`) {
    setEditingFor(`${worktree}\n${path}`);
    setEditing(false);
  }
  const key = draftKey(worktree, path);
  const dirty = useIsDirty(worktree, path);
  const editorRef = useRef<DiffEditEvent["editor"] | null>(null);
  const loadedTextRef = useRef<string | null>(null);
  const draftSyncTimer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<unknown> | null>(null);
  const wrap = usePreferences((s) => s.wrap);
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const setPreference = usePreferences((s) => s.set);
  const toggleIgnoreWhitespace = () => setPreference("diffIgnoreWhitespace", !ignoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inline = lineDiffType(usePreferences((s) => s.diffInline));
  const indicators = usePreferences((s) => s.diffIndicators);
  const q = useQuery({
    queryKey: source?.queryKey ?? keys.diff(worktree, path),
    queryFn: () => (source ? source.load() : api.diff(worktree, path, oldPath)),
  });

  // the diff settings change the diff, so they are part of its cache keys
  const signature = diffSignature({ diffIgnoreWhitespace: ignoreWhitespace, diffContext: context });
  // diffs of one path from other sources (a commit, an earlier review) must not share highlight caches
  const sourceKey = source ? JSON.stringify(source.queryKey) : "worktree";
  // the highlight caches' version of this diff's content
  const version = `${sourceKey}:${q.dataUpdatedAt}:${signature}`;
  const fileDiff = useMemo(() => {
    const changes = q.data?.changes;
    if (!q.data || !changes || unrenderable(q.data.old) || unrenderable(q.data.new)) return undefined;
    const text = (c: FileContent | null) => (c?.kind === "text" ? c.content : "");
    const v = `${sourceKey}:${q.dataUpdatedAt}`;
    return diffFiles(
      { name: oldPath ?? path, contents: text(q.data.old), cacheKey: `${worktree}:old:${path}:${v}:${signature}` },
      { name: path, contents: text(q.data.new), cacheKey: `${worktree}:new:${path}:${v}:${signature}` },
      changes,
      { diffIgnoreWhitespace: ignoreWhitespace, diffContext: context },
    );
  }, [q.data, q.dataUpdatedAt, sourceKey, worktree, path, oldPath, signature, ignoreWhitespace, context]);

  const newSide = q.data?.new;
  const newDiskText = newSide?.kind === "text" ? newSide.content : null;
  const newDiskTextRef = useRef<string | null>(newDiskText);
  newDiskTextRef.current = newDiskText;
  const canEdit = !!editable && !dialog && !!fileDiff && newSide?.kind === "text" && !newSide.lossy && !newSide.symlink;
  const isEditing = editing && canEdit && style !== "fluid";
  const base = useDraftStore((s) => s.drafts[key]?.base);
  const changedOnDisk = isEditing && base !== undefined && newDiskText !== null && newDiskText !== base;

  // Freeze the diff snapshot and version for the entire edit session so neither
  // the first keystroke (`dirty` flipping), live disk refreshes, nor `⌘S` can
  // remount the editor and clobber typing or caret position.
  const frozenDiffRef = useRef<typeof fileDiff>(undefined);
  if (!isEditing) frozenDiffRef.current = fileDiff;
  const activeFileDiff = isEditing ? (frozenDiffRef.current ?? fileDiff) : fileDiff;

  // CodeView keeps an item it shows until the item's version changes: count every
  // change of the diff (new data, other diff settings), comments, or edit toggle.
  const contentKey = isEditing
    ? `edit:${worktree}:${path}`
    : `${q.dataUpdatedAt}:${signature}:${comments?.signature ?? ""}`;
  const [revision, setRevision] = useState({ key: contentKey, n: 1 });
  if (revision.key !== contentKey) setRevision({ key: contentKey, n: revision.n + 1 });
  const annotations = comments?.annotations;
  const items = useMemo(
    (): CodeViewDiffItem[] =>
      activeFileDiff
        ? [{ id: path, type: "diff", fileDiff: activeFileDiff, annotations, version: revision.n, edit: isEditing }]
        : [],
    [activeFileDiff, annotations, revision.n, path, isEditing],
  );

  const save = useCallback(
    async (mode: "manual" | "auto" | "force" = "manual") => {
      if (saving.current) {
        await saving.current;
        if (mode === "auto") return;
      }
      const ed = editorRef.current ?? handle.current?.getEditor(path);
      const draft = useDraftStore.getState().drafts[key];
      if (!ed || !draft) return;
      const diskText = newDiskTextRef.current;
      if (mode === "auto" && diskText !== null && diskText !== draft.base) return;
      const text = ed.getText();
      saving.current = saveDraft(qc, worktree, path, text, mode === "force" ? null : draft.base, {
        auto: mode === "auto",
        typedSince: () => ed.getText() !== text,
      });
      try {
        await saving.current;
        if (!useDraftStore.getState().drafts[key]) loadedTextRef.current = text;
        await qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      } finally {
        saving.current = null;
      }
    },
    [qc, worktree, path, key],
  );

  // Register active editor for ⌘S while editing inside DiffViewer, and flush any
  // debounced draft text if the user navigates away before saving.
  useEffect(() => {
    if (!isEditing) return;
    const active = {
      key,
      save: (auto?: boolean) => save(auto ? "auto" : "manual"),
      getText: () => (editorRef.current ?? handle.current?.getEditor(path))?.getText() ?? "",
    };
    useDraftStore.getState().setActive(active);
    const focusLine = (lineNumber: number) => {
      const ed = editorRef.current ?? handle.current?.getEditor(path);
      if (!ed) return false;
      ed.focus({ lineNumber });
      return true;
    };
    if (window.__alderE2EHeadless) window.__alderFocusEditor = focusLine;
    return () => {
      window.clearTimeout(draftSyncTimer.current);
      const store = useDraftStore.getState();
      const ed = editorRef.current ?? handle.current?.getEditor(path);
      const draft = store.drafts[key];
      if (ed && draft) store.updateText(key, ed.getText());
      if (store.active === active) store.setActive(null);
      store.setMounted(key, false);
      if (window.__alderFocusEditor === focusLine) delete window.__alderFocusEditor;
      editorRef.current = null;
    };
  }, [isEditing, key, path, save]);

  const onItemEditChange = (event: DiffEditEvent) => {
    editorRef.current = event.editor;
    const clean = useDraftStore.getState().drafts[key]?.base ?? loadedTextRef.current ?? newDiskText;
    if (clean === null) return;
    const store = useDraftStore.getState();
    const text = event.editor.getText();
    if (text.length === clean.length && text === clean) {
      window.clearTimeout(draftSyncTimer.current);
      store.clear(key);
      return;
    }
    store.markDirty(key, clean, text);
    window.clearTimeout(draftSyncTimer.current);
    draftSyncTimer.current = window.setTimeout(() => useDraftStore.getState().updateText(key, text), 500);
  };

  const onSetStyle = async (next: Preferences["diffStyle"]) => {
    if (isEditing && next === "fluid") {
      if (useDraftStore.getState().drafts[key]) await save("manual");
      if (useDraftStore.getState().drafts[key]) return;
      setEditing(false);
    }
    setStyle(next);
  };

  const toggleEdit = async () => {
    if (isEditing) {
      if (useDraftStore.getState().drafts[key]) await save("manual");
      if (!useDraftStore.getState().drafts[key]) setEditing(false);
      return;
    }
    if (useDraftStore.getState().drafts[key]) {
      toast.info("此文件在代码视图有未保存修改，请先保存后再在 Diff 中编辑");
      return;
    }
    loadedTextRef.current = newDiskText;
    if (style === "fluid") setStyle("split");
    setEditing(true);
  };

  const discardEdit = () => {
    window.clearTimeout(draftSyncTimer.current);
    useDraftStore.getState().clear(key);
    loadedTextRef.current = null;
    setEditing(false);
  };

  // The gutter "+" comments on the selected lines when there are some (a drag selects them),
  // else on the hovered one. A comment's lines stay selected afterwards, so the next "+"
  // would reuse them: clear the selection once the library is done with the click.
  const onGutterUtilityClick =
    comments && fileDiff
      ? (range: SelectedLineRange) => {
          comments.onAdd(range, fileDiff);
          requestAnimationFrame(() => handle.current?.setSelectedLines(null));
        }
      : undefined;

  // a raster image is compared as pictures, not bytes: the worktree against HEAD,
  // or the blobs a source names (a commit, a comparison)
  const image = useMemo(() => {
    if (!q.data || previewKind(path) !== "image" || (source && !source.images)) return null;
    const version = q.dataUpdatedAt;
    const old = source?.images?.old;
    const neu = source?.images?.new;
    const before = oldPath ?? path;
    return {
      oldUrl: !q.data.old
        ? null
        : old
          ? api.rawUrl(worktree, before, { oid: old })
          : api.rawUrl(worktree, before, { revision: "HEAD", version }),
      newUrl: !q.data.new
        ? null
        : neu
          ? api.rawUrl(worktree, path, { oid: neu })
          : api.rawUrl(worktree, path, { version }),
    };
  }, [q.data, q.dataUpdatedAt, source, worktree, path, oldPath]);
  const reason = q.data && !image ? (unrenderable(q.data.old) ?? unrenderable(q.data.new)) : null;
  // computed and showable: a diff still loading, unviewable or failed has no change stops either
  const ready = !!fileDiff && !reason && !q.error && !placeholder;
  const stops = useMemo(() => (placeholder ? [] : changeStops(fileDiff)), [fileDiff, placeholder]);
  // A diff with no hunk draws nothing in any layout: say why instead of a blank page.
  const unchanged = useMemo((): Unchanged | null => {
    if (!ready || !fileDiff || fileDiff.hunks.length > 0 || !q.data) return null;
    if (ignoreWhitespace && (q.data.changes?.exact.length ?? 0) > 0) return "whitespace";
    if (!q.data.old) return "created";
    if (!q.data.new) return "removed";
    if (oldPath && oldPath !== path) return "renamed";
    return "same";
  }, [ready, fileDiff, q.data, ignoreWhitespace, oldPath, path]);
  const stats = useMemo(() => {
    if (!fileDiff) return null;
    let add = 0;
    let del = 0;
    for (const h of fileDiff.hunks) {
      add += h.additionLines;
      del += h.deletionLines;
    }
    return { add, del, created: !q.data?.old, removed: !q.data?.new };
  }, [fileDiff, q.data]);

  // Change navigation: F7 / ⇧F7 (VS Code) and the ↑↓ buttons.
  // back to "no change selected" when the diff changes (React docs: adjust state while rendering, not in an effect)
  const [at, setAt] = useState(-1);
  const [atFor, setAtFor] = useState(fileDiff);
  if (atFor !== fileDiff) {
    setAtFor(fileDiff);
    setAt(-1);
  }
  // the fluid layout has its own columns: it scrolls to the change it is asked for
  const fluid = style === "fluid";
  const [fluidTarget, setFluidTarget] = useState<{ index: number; seq: number } | null>(null);
  const [fluidLineTarget, setFluidLineTarget] = useState<{
    line: number;
    side: "additions" | "deletions";
    seq: number;
  } | null>(null);
  const go = useCallback(
    (dir: 1 | -1) => {
      if (!stops.length) return;
      const next = at < 0 ? (dir === 1 ? 0 : stops.length - 1) : (at + dir + stops.length) % stops.length;
      setAt(next);
      if (fluid) {
        setFluidTarget((t) => ({ index: next, seq: (t?.seq ?? 0) + 1 }));
        return;
      }
      const s = stops[next];
      handle.current?.scrollTo({ type: "line", id: path, lineNumber: s.line, side: s.side, align: "center" });
      handle.current?.setSelectedLines({ id: path, range: { start: s.line, end: s.line, side: s.side } });
    },
    [stops, at, path, fluid],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey) return;
      // Background DiffViewer must not step while a modal dialog (e.g. GitDetailDialog) is on top
      if (!dialog && hasModalDialog()) return;
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, go]);

  // in the main area, the change review's n / p step through this diff and "open file" keeps the current changed line
  const activeLine = stops[Math.max(at, 0)]?.line ?? null;
  useEffect(() => {
    if (dialog) return;
    const { setGo, clearGo, setCurrentLine } = useDiffNav.getState();
    setGo(go);
    setCurrentLine(activeLine);
    return () => {
      clearGo(go);
      setCurrentLine(null);
    };
  }, [dialog, go, activeLine]);

  // respond to explicit line jumps (e.g. clicking a review comment in CommentsPanel)
  const jumpTarget = useDiffNav((s) => s.jumpTarget);
  useEffect(() => {
    if (dialog || !jumpTarget || jumpTarget.path !== path || !fileDiff) return;
    const { line, side, seq } = jumpTarget;
    useDiffNav.getState().clearJump(seq);
    if (fluid) {
      setFluidLineTarget({ line, side, seq });
      return;
    }
    requestAnimationFrame(() => {
      handle.current?.scrollTo({ type: "line", id: path, lineNumber: line, side, align: "center" });
      handle.current?.setSelectedLines({ id: path, range: { start: line, end: line, side } });
    });
  }, [dialog, jumpTarget, path, fileDiff, fluid]);

  const activeBlocks = useMemo(() => {
    const ch = q.data?.changes;
    if (!ch || placeholder) return [];
    return (ignoreWhitespace ? ch.ignoring_whitespace : null) ?? ch.exact;
  }, [q.data, ignoreWhitespace, placeholder]);

  const oldSide = q.data?.old ?? null;
  const oldText = oldSide === null ? "" : oldSide.kind === "text" && !oldSide.lossy ? oldSide.content : null;
  const canRevertHunk =
    canEdit &&
    !isEditing &&
    !dirty &&
    oldText !== null &&
    newDiskText !== null &&
    activeBlocks.length > 0 &&
    activeBlocks.length === stops.length;
  const [reverting, setReverting] = useState(false);

  const revertCurrentHunk = useCallback(async () => {
    if (!canRevertHunk || reverting || oldText === null || newDiskText === null) return;
    const idx = at < 0 ? 0 : Math.min(at, activeBlocks.length - 1);
    const block = activeBlocks[idx];
    if (!block) return;
    const before = newDiskText;
    const after = revertBlock(oldText, before, block);
    if (after === before) return;
    setReverting(true);
    try {
      await api.writeFile(worktree, path, after, before);
      qc.invalidateQueries({ queryKey: keys.file(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      qc.invalidateQueries({ queryKey: keys.changes(worktree) });
      qc.invalidateQueries({ queryKey: ["diff", worktree, path] });
      toast.success(`已还原第 ${idx + 1} 处改动`, {
        action: {
          label: "撤销",
          onClick: () => {
            void api
              .writeFile(worktree, path, before, after)
              .then(() => {
                qc.invalidateQueries({ queryKey: keys.file(worktree, path) });
                qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
                qc.invalidateQueries({ queryKey: keys.changes(worktree) });
                qc.invalidateQueries({ queryKey: ["diff", worktree, path] });
              })
              .catch((err) => {
                toast.error(
                  err instanceof ApiError && err.code === "file_changed"
                    ? "文件已在磁盘上变更，无法撤销"
                    : "无法撤销还原",
                );
              });
          },
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "file_changed") {
        toast.error("文件已在磁盘上被修改，未执行还原");
        qc.invalidateQueries({ queryKey: keys.diff(worktree, path) });
      } else {
        toast.error("还原改动块失败", { description: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setReverting(false);
    }
  }, [canRevertHunk, reverting, oldText, newDiskText, at, activeBlocks, worktree, path, qc]);

  const lineHeight = useCodeLineHeight();
  const themeType = useCodeThemeType();
  return {
    handle,
    setScroller,
    goToDefinition,
    findReferences,
    canEdit,
    canRevertHunk,
    reverting,
    revertCurrentHunk: () => void revertCurrentHunk(),
    isEditing,
    dirty,
    changedOnDisk,
    toggleEdit: () => void toggleEdit(),
    save: () => void save("manual"),
    overwrite: () => void save("force"),
    discardEdit,
    onItemEditChange,
    style,
    setStyle: (v: Preferences["diffStyle"]) => void onSetStyle(v),
    wrap,
    ignoreWhitespace,
    toggleIgnoreWhitespace,
    unchanged,
    lineHeight,
    themeType,
    inline,
    indicators,
    q,
    items,
    onGutterUtilityClick,
    reason,
    image,
    fluid,
    fluidTarget,
    fluidLineTarget,
    fileDiff,
    version,
    stops,
    stats,
    at,
    go,
  };
}

import type { FileDiffMetadata } from "@pierre/diffs";
import type { EditorChangeEvent, EditorType } from "@pierre/diffs/edit";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { keys } from "@/api";
import { type Preferences, usePreferences } from "@/lib/state/preferences";

import { draftKey, useDraftStore, useIsDirty } from "../../draft-store";
import { AUTO_SAVE_DELAY_MS, saveDraft } from "../../save";
import type { ViewerHandle } from "../../viewer";

export type DiffEditEvent = EditorChangeEvent<EditorType, undefined, undefined>;

type Params = {
  worktree: string;
  path: string;
  canEdit: boolean;
  style: Preferences["diffStyle"];
  setStyle: (v: Preferences["diffStyle"]) => void;
  fileDiff: FileDiffMetadata | undefined;
  newDiskText: string | null;
  handle: RefObject<ViewerHandle | null>;
  scroller: HTMLElement | null;
};

/**
 * In-place editing session for DiffViewer: freezes the diff snapshot while
 * editing so live disk refreshes and ⌘S never remount the editor, tracks dirty
 * state in draft-store, and handles safe conflict-checked saves & auto-save.
 */
export function useDiffEditing({
  worktree,
  path,
  canEdit,
  style,
  setStyle,
  fileDiff,
  newDiskText,
  handle,
  scroller,
}: Params) {
  const qc = useQueryClient();
  const autoSave = usePreferences((s) => s.autoSave);
  const [editing, setEditing] = useState(false);
  const [frozenDiff, setFrozenDiff] = useState<FileDiffMetadata | undefined>(undefined);
  const [editingFor, setEditingFor] = useState(`${worktree}\n${path}`);
  if (editingFor !== `${worktree}\n${path}`) {
    setEditingFor(`${worktree}\n${path}`);
    setEditing(false);
    setFrozenDiff(undefined);
  }
  const key = draftKey(worktree, path);
  const dirty = useIsDirty(worktree, path);
  const editorRef = useRef<DiffEditEvent["editor"] | null>(null);
  const loadedTextRef = useRef<string | null>(null);
  const autoSaveTimer = useRef<number | undefined>(undefined);
  const draftSyncTimer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<unknown> | null>(null);
  const newDiskTextRef = useRef<string | null>(newDiskText);
  useLayoutEffect(() => {
    newDiskTextRef.current = newDiskText;
  }, [newDiskText]);

  const isEditing = editing && canEdit && style !== "fluid";
  const base = useDraftStore((s) => s.drafts[key]?.base);
  const changedOnDisk = isEditing && base !== undefined && newDiskText !== null && newDiskText !== base;

  const activeFileDiff = isEditing ? (frozenDiff ?? fileDiff) : fileDiff;

  const save = useCallback(
    async (mode: "manual" | "auto" | "force" = "manual") => {
      window.clearTimeout(autoSaveTimer.current);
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
    [qc, worktree, path, key, handle],
  );

  // Register active editor for ⌘S while editing inside DiffViewer, and flush any
  // debounced draft text (plus auto-save if enabled) if the user navigates away.
  useEffect(() => {
    if (!isEditing) return;
    const store = useDraftStore.getState();
    store.setMounted(key, true);
    const active = {
      key,
      save: (auto?: boolean) => save(auto ? "auto" : "manual"),
      getText: () => (editorRef.current ?? handle.current?.getEditor(path))?.getText() ?? "",
    };
    store.setActive(active);
    const focusLine = (lineNumber: number) => {
      const ed = editorRef.current ?? handle.current?.getEditor(path);
      if (!ed) return false;
      const host = document.querySelector("diffs-container");
      if (!host?.shadowRoot?.querySelector('[contenteditable="true"]')) return false;
      ed.focus({ lineNumber });
      return true;
    };
    if (window.__alderE2EHeadless) window.__alderFocusEditor = focusLine;
    return () => {
      window.clearTimeout(autoSaveTimer.current);
      window.clearTimeout(draftSyncTimer.current);
      const curStore = useDraftStore.getState();
      const ed = editorRef.current ?? handle.current?.getEditor(path);
      const draft = curStore.drafts[key];
      if (curStore.active === active) curStore.setActive(null);
      curStore.setMounted(key, false);
      if (window.__alderFocusEditor === focusLine) delete window.__alderFocusEditor;
      editorRef.current = null;
      if (!ed || !draft) return;
      const text = ed.getText();
      curStore.updateText(key, text);
      if (usePreferences.getState().autoSave === "off") return;
      void saveDraft(qc, worktree, path, text, draft.base, {
        auto: true,
        typedSince: () => useDraftStore.getState().drafts[key]?.text !== text,
      });
    };
  }, [isEditing, qc, worktree, key, path, save, handle]);

  // auto-save "focus": save when focus leaves the diff editor
  useEffect(() => {
    if (!isEditing || autoSave !== "focus" || !scroller) return;
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && scroller.contains(e.relatedTarget))) void save("auto");
    };
    scroller.addEventListener("focusout", onFocusOut);
    return () => scroller.removeEventListener("focusout", onFocusOut);
  }, [isEditing, autoSave, scroller, save]);

  const onItemEditChange = (event: DiffEditEvent) => {
    editorRef.current = event.editor;
    const clean = useDraftStore.getState().drafts[key]?.base ?? loadedTextRef.current ?? newDiskText;
    if (clean === null) return;
    const store = useDraftStore.getState();
    const text = event.editor.getText();
    if (text.length === clean.length && text === clean) {
      window.clearTimeout(autoSaveTimer.current);
      window.clearTimeout(draftSyncTimer.current);
      store.clear(key);
      return;
    }
    store.markDirty(key, clean, text);
    window.clearTimeout(draftSyncTimer.current);
    draftSyncTimer.current = window.setTimeout(() => useDraftStore.getState().updateText(key, text), 500);
    if (usePreferences.getState().autoSave === "delay") {
      window.clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = window.setTimeout(() => void save("auto"), AUTO_SAVE_DELAY_MS);
    }
  };

  const onSetStyle = async (next: Preferences["diffStyle"]) => {
    if (isEditing && next === "fluid") {
      if (useDraftStore.getState().drafts[key]) await save("manual");
      if (useDraftStore.getState().drafts[key]) return;
      setEditing(false);
      setFrozenDiff(undefined);
    }
    setStyle(next);
  };

  const toggleEdit = async () => {
    if (isEditing) {
      if (useDraftStore.getState().drafts[key]) await save("manual");
      if (!useDraftStore.getState().drafts[key]) {
        setEditing(false);
        setFrozenDiff(undefined);
      }
      return;
    }
    if (useDraftStore.getState().drafts[key]) {
      toast.info("此文件在代码视图有未保存修改，请先保存后再在 Diff 中编辑");
      return;
    }
    loadedTextRef.current = newDiskText;
    setFrozenDiff(fileDiff);
    if (style === "fluid") setStyle("split");
    setEditing(true);
  };

  const discardEdit = () => {
    window.clearTimeout(autoSaveTimer.current);
    window.clearTimeout(draftSyncTimer.current);
    useDraftStore.getState().clear(key);
    loadedTextRef.current = null;
    setEditing(false);
    setFrozenDiff(undefined);
  };

  return {
    isEditing,
    dirty,
    changedOnDisk,
    activeFileDiff,
    toggleEdit: () => void toggleEdit(),
    save: () => void save("manual"),
    overwrite: () => void save("force"),
    discardEdit,
    onItemEditChange,
    setStyle: (v: Preferences["diffStyle"]) => void onSetStyle(v),
  };
}

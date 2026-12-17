import type { FileDiffMetadata } from "@pierre/diffs";
import type { EditorChangeEvent, EditorType } from "@pierre/diffs/edit";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { keys } from "@/api";
import type { Preferences } from "@/lib/state/preferences";

import { draftKey, useDraftStore, useIsDirty } from "../../draft-store";
import { saveDraft } from "../../save";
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
};

/**
 * In-place editing session for DiffViewer: freezes the diff snapshot while
 * editing so live disk refreshes and ⌘S never remount the editor, tracks dirty
 * state in draft-store, and handles safe conflict-checked saves.
 */
export function useDiffEditing({ worktree, path, canEdit, style, setStyle, fileDiff, newDiskText, handle }: Params) {
  const qc = useQueryClient();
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
  const newDiskTextRef = useRef<string | null>(newDiskText);
  newDiskTextRef.current = newDiskText;

  const isEditing = editing && canEdit && style !== "fluid";
  const base = useDraftStore((s) => s.drafts[key]?.base);
  const changedOnDisk = isEditing && base !== undefined && newDiskText !== null && newDiskText !== base;

  // Freeze the diff snapshot while editing so neither the first keystroke,
  // live disk refreshes, nor ⌘S can remount the editor and clobber typing.
  const frozenDiffRef = useRef<FileDiffMetadata | undefined>(undefined);
  if (!isEditing) frozenDiffRef.current = fileDiff;
  const activeFileDiff = isEditing ? (frozenDiffRef.current ?? fileDiff) : fileDiff;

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
    [qc, worktree, path, key, handle],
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
      const host = document.querySelector("diffs-container");
      if (!host?.shadowRoot?.querySelector('[contenteditable="true"]')) return false;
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
  }, [isEditing, key, path, save, handle]);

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

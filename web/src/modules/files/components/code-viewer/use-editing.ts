import type { LineAnnotation } from "@pierre/diffs";
import type { EditorChangeEvent, EditorType } from "@pierre/diffs/edit";
import type { CodeViewFileItem } from "@pierre/diffs/react";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { type FileContent, keys } from "@/api";
import { usePreferences } from "@/lib/state/preferences";

import { draftKey, useDraftStore, useIsDirty } from "../../draft-store";
import { useEditorStore } from "../../editor-store";
import { AUTO_SAVE_DELAY_MS, saveDraft } from "../../save";
import type { ViewerHandle } from "../../viewer";
import { computeAlignedEditScrollTop } from "./libs";

type ChangeEvent = EditorChangeEvent<EditorType, undefined, undefined>;
type Editable = ChangeEvent["editor"];
/** By hand (⌘S: asks before overwriting a file changed on disk), auto-save, or overwrite without asking. */
type SaveMode = "manual" | "auto" | "force";
type ClickScrollAnchor = {
  line: number;
  character: number;
  scrollTop: number;
  scrollLeft: number;
  lineOffsetY: number | null;
};
type FocusTarget = {
  line: number;
  character: number;
};

/**
 * Editing the working copy's file: the code view becomes an editor on demand.
 *
 * Read-only browsing keeps `edit: false` so switching across files never
 * instantiates a main-thread `CodeEditor` or `@pierre/highlights` Wasm
 * `LiveTokenizer`. Clicking into a code line (or opening a newly created file
 * or a restored Hot Exit draft) seamlessly activates the editor in place.
 */
export function useEditing(
  worktree: string,
  path: string,
  data: FileContent | null | undefined,
  dataUpdatedAt: number,
  working: boolean,
  handle: RefObject<ViewerHandle | null>,
  viewportScroller: HTMLElement | null,
  editScroller: HTMLElement | null,
  annotations?: LineAnnotation[],
  annotationSig = "",
) {
  const key = draftKey(worktree, path);
  const qc = useQueryClient();
  const autoSave = usePreferences((s) => s.autoSave);
  const editable = working && data?.kind === "text" && !data.lossy && !data.symlink;
  const hasDraft = useDraftStore((s) => s.drafts[key] !== undefined);
  const shouldFocusNew = useDraftStore((s) => s.focusNext === key);

  // Lazy edit activation per file: stays off during pure reading, turns on automatically
  // on click into code, newly created files, or restored Hot Exit drafts.
  const [editState, setEditState] = useState<{ key: string; active: boolean }>(() => ({
    key,
    active: hasDraft || shouldFocusNew,
  }));
  if (editState.key !== key) {
    setEditState({ key, active: hasDraft || shouldFocusNew });
  } else if (!editState.active && (hasDraft || shouldFocusNew)) {
    setEditState({ key, active: true });
  }
  const editActive = editable && editState.active;
  const editActiveRef = useRef(editActive);
  editActiveRef.current = editActive;

  // Keep ViewportCode visible underneath until EditableCodeView has mounted its Shadow DOM
  // and aligned its scroll position to the clicked line (zero blank flash, zero scroll jump).
  const [readyState, setReadyState] = useState<{ key: string; ready: boolean }>({ key, ready: false });
  if (readyState.key !== key || (!editActive && readyState.ready)) {
    setReadyState({ key, ready: false });
  }
  const editorReady = editActive && readyState.key === key && readyState.ready;

  const activateEdit = useCallback(() => {
    setEditState((prev) => (prev.key === key && prev.active ? prev : { key, active: true }));
  }, [key]);

  const [item, setItem] = useState<CodeViewFileItem | null>(null);
  const shown = useRef<CodeViewFileItem | null>(null);
  const versionSeq = useRef(0);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const lastSig = useRef(`${path}:${annotationSig}`);
  const pendingFocusTarget = useRef<FocusTarget | null>(null);
  const pendingAnchor = useRef<ClickScrollAnchor | null>(null);
  /** The disk text the shown item was read from: where the next edits start. */
  const loaded = useRef("");
  const editor = useRef<Editable | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const draftSyncTimer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<unknown> | null>(null);

  const show = useCallback(
    (contents: string, contentKey: number, edit: boolean) => {
      const version = ++versionSeq.current;
      const next: CodeViewFileItem = {
        id: path,
        type: "file",
        // new cacheKey per content revision, so the worker never serves stale tokens
        file: { name: path, contents, cacheKey: `${worktree}:${path}:${contentKey}` },
        annotations: annotationsRef.current,
        version,
        edit,
      };
      shown.current = next;
      setItem(next);
    },
    [worktree, path],
  );

  // Toggle `edit` on the currently displayed item without changing its highlight cacheKey
  useEffect(() => {
    const cur = shown.current;
    if (!cur || cur.id !== path || Boolean(cur.edit) === editActive) return;
    const version = ++versionSeq.current;
    const next: CodeViewFileItem = { ...cur, edit: editActive, version };
    shown.current = next;
    setItem(next);
  }, [editActive, path]);

  // Sync inline comment threads into the CodeView item without losing any unsaved editor edits
  useEffect(() => {
    const sig = `${path}:${annotationSig}`;
    if (lastSig.current === sig) return;
    lastSig.current = sig;
    const cur = shown.current;
    if (!cur || cur.id !== path) return;
    const live = handle.current?.getEditor(path)?.getText() ?? cur.file.contents;
    const version = ++versionSeq.current;
    const next: CodeViewFileItem = {
      ...cur,
      file:
        live === cur.file.contents
          ? cur.file
          : { ...cur.file, contents: live, cacheKey: `${worktree}:${path}:${version}` },
      annotations: annotationsRef.current,
      version,
    };
    shown.current = next;
    setItem(next);
  }, [annotationSig, worktree, path, handle]);

  useEffect(() => {
    if (data?.kind !== "text") {
      shown.current = null;
      setItem(null);
      return;
    }
    const store = useDraftStore.getState();
    const draft = store.drafts[key];
    // edits live in this mounted editor: they win over what the disk says now
    if (shown.current?.id === path && draft && store.mounted[key]) return;
    // the editor already shows this text (our own save, read back)
    if (shown.current?.id === path && handle.current?.getEditor(path)?.getText() === data.content) return;
    if (draft) store.setMounted(key, true);
    loaded.current = data.content;
    const shouldEdit = editable && (draft !== undefined || store.focusNext === key || editActiveRef.current);
    show(draft?.text ?? data.content, dataUpdatedAt, shouldEdit);
  }, [data, dataUpdatedAt, key, path, handle, show, editable]);

  // Once the lazily activated editor mounts its contenteditable surface, align its
  // scroll position to the clicked line's exact viewport offset (no jump) and reveal it.
  useEffect(() => {
    if (!editActive || !item?.edit || !editScroller) return;
    let tries = 0;
    let focusTimer = 0;
    let appliedInitialScroll = false;

    const markReady = () => {
      setReadyState((prev) => (prev.key === key && prev.ready ? prev : { key, ready: true }));
    };

    const attempt = () => {
      const ed = handle.current?.getEditor(path);
      const shadowRoot = editScroller.querySelector("diffs-container")?.shadowRoot;
      const editableRoot = shadowRoot?.querySelector('[contenteditable="true"]');
      const anchor = pendingAnchor.current;
      const focusTarget = pendingFocusTarget.current;

      if (ed && editableRoot && shadowRoot) {
        if (anchor) {
          if (!appliedInitialScroll) {
            editScroller.scrollTop = anchor.scrollTop;
            editScroller.scrollLeft = anchor.scrollLeft;
            appliedInitialScroll = true;
          }
          const editLineEl = shadowRoot.querySelector<HTMLElement>(`[data-line="${anchor.line}"]`);
          if (editLineEl || tries >= 25) {
            const actualOffsetY = editLineEl
              ? editLineEl.getBoundingClientRect().top - editScroller.getBoundingClientRect().top
              : null;
            const targetTop = computeAlignedEditScrollTop(
              editScroller.scrollTop,
              anchor.scrollTop,
              actualOffsetY,
              anchor.lineOffsetY,
            );
            editScroller.scrollTop = targetTop;
            editScroller.scrollLeft = anchor.scrollLeft;
            ed.focus({
              lineNumber: anchor.line,
              character: anchor.character,
              preventScroll: editLineEl !== null,
            });
            // Re-assert exact scroll position in case focusing contenteditable nudged scroll
            editScroller.scrollTop = targetTop;
            editScroller.scrollLeft = anchor.scrollLeft;
            pendingAnchor.current = null;
            pendingFocusTarget.current = null;
            markReady();
            return;
          }
        } else if (focusTarget !== null) {
          if (focusTarget.line > 1) {
            handle.current?.scrollTo({ type: "line", id: path, lineNumber: focusTarget.line, align: "center" });
          }
          ed.focus({ lineNumber: focusTarget.line, character: focusTarget.character });
          if (editScroller.contains(document.activeElement) || tries >= 40) {
            pendingFocusTarget.current = null;
            markReady();
            return;
          }
        } else {
          markReady();
          return;
        }
      }

      if (++tries >= 60) {
        pendingAnchor.current = null;
        pendingFocusTarget.current = null;
        markReady();
        return;
      }
      focusTimer = window.setTimeout(attempt, 16);
    };
    focusTimer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(focusTimer);
  }, [editActive, item, key, path, handle, editScroller]);

  const save = useCallback(
    async (mode: SaveMode = "manual") => {
      window.clearTimeout(timer.current);
      if (saving.current) {
        // one write at a time; a save by hand still writes what is newer afterwards
        await saving.current;
        if (mode === "auto") return;
      }
      const ed = handle.current?.getEditor(path);
      const draft = useDraftStore.getState().drafts[key];
      if (!ed || !draft) return;
      // auto-save never writes over a file the agent changed meanwhile
      const disk = qc.getQueryData<FileContent | null>(keys.file(worktree, path));
      if (mode === "auto" && disk?.kind === "text" && disk.content !== draft.base) return;
      const text = ed.getText();
      saving.current = saveDraft(qc, worktree, path, text, mode === "force" ? null : draft.base, {
        auto: mode === "auto",
        typedSince: () => ed.getText() !== text,
      });
      try {
        await saving.current;
      } finally {
        saving.current = null;
      }
    },
    [qc, worktree, path, key, handle],
  );

  /** Drop the edits and show the file as it is on disk. */
  const discard = () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(draftSyncTimer.current);
    useDraftStore.getState().clear(key);
    if (data?.kind !== "text") return;
    loaded.current = data.content;
    show(data.content, Date.now(), editActive);
  };

  // ⌘S and the window's close go to the editor shown
  useEffect(() => {
    if (!editable) return;
    const active = {
      key,
      save: (auto?: boolean) => save(auto ? "auto" : "manual"),
      getText: () => handle.current?.getEditor(path)?.getText() ?? "",
    };
    useDraftStore.getState().setActive(active);
    const focusLine = (lineNumber: number, character = 0) => {
      const ed = handle.current?.getEditor(path);
      const editableRoot = editScroller
        ?.querySelector("diffs-container")
        ?.shadowRoot?.querySelector('[contenteditable="true"]');
      if (!ed || !editableRoot) {
        pendingAnchor.current = null;
        pendingFocusTarget.current = { line: lineNumber, character };
        activateEdit();
        return false;
      }
      pendingFocusTarget.current = null;
      ed.focus({ lineNumber, character });
      return editScroller ? editScroller.contains(document.activeElement) : true;
    };
    if (window.__alderE2EHeadless) window.__alderFocusEditor = focusLine;
    return () => {
      if (useDraftStore.getState().active === active) useDraftStore.getState().setActive(null);
      if (window.__alderFocusEditor === focusLine) delete window.__alderFocusEditor;
    };
  }, [editable, key, path, handle, editScroller, save, activateEdit]);

  // auto-save "focus": when the focus leaves the editor (another view, the tree, another app)
  useEffect(() => {
    if (!editable || autoSave !== "focus" || !editScroller) return;
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && editScroller.contains(e.relatedTarget))) void save("auto");
    };
    editScroller.addEventListener("focusout", onFocusOut);
    return () => editScroller.removeEventListener("focusout", onFocusOut);
  }, [editable, autoSave, editScroller, save]);

  // a file just created: put the caret in it once its editor is attached.
  // Until the focus is really in the code view: the file tree takes it back
  // to the new row as its name field goes away.
  useEffect(() => {
    if (!item?.edit || !editScroller || useDraftStore.getState().focusNext !== key) return;
    // timers, not animation frames: WebKit runs none while the window is covered
    let tries = 0;
    let focusTimer = 0;
    const attempt = () => {
      handle.current?.getEditor(path)?.focus({ lineNumber: 1 });
      if (editScroller.contains(document.activeElement) || ++tries >= 60) {
        useDraftStore.setState({ focusNext: null });
        return;
      }
      focusTimer = window.setTimeout(attempt, 16);
    };
    focusTimer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(focusTimer);
  }, [item, key, path, handle, editScroller]);

  // leaving with unsaved edits (or stepping into read-only blame history): flush latest text into the persisted draft, and auto-save if enabled
  useEffect(() => {
    if (!editable) return;
    return () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(draftSyncTimer.current);
      pendingFocusTarget.current = null;
      pendingAnchor.current = null;
      const store = useDraftStore.getState();
      const ed = editor.current ?? handle.current?.getEditor(path);
      const draft = store.drafts[key];
      editor.current = null;
      if (shown.current?.id === path) shown.current = null;
      store.setMounted(key, false);
      if (!ed || !draft) return;
      const text = ed.getText();
      store.updateText(key, text);
      if (usePreferences.getState().autoSave === "off") return;
      void saveDraft(qc, worktree, path, text, draft.base, {
        auto: true,
        // opened again and edited meanwhile: those edits stay
        typedSince: () => useDraftStore.getState().drafts[key]?.text !== text,
      });
    };
  }, [qc, worktree, path, key, handle, editable]);

  const onItemEditChange = (event: ChangeEvent) => {
    editor.current = event.editor;
    // the text the edits started from: the editor reports new contents we
    // gave it (the disk's version) as a change too, and undoing back to it
    // leaves nothing to save
    const store = useDraftStore.getState();
    const clean = store.drafts[key]?.base ?? loaded.current;
    const text = event.file.contents;
    if (text.length === clean.length && text === clean) {
      window.clearTimeout(timer.current);
      window.clearTimeout(draftSyncTimer.current);
      store.clear(key);
      return;
    }
    store.markDirty(key, loaded.current, text);
    // Debounce persisting keystrokes to state/drafts.json so typing stays lag-free while Hot Exit stays fresh
    window.clearTimeout(draftSyncTimer.current);
    draftSyncTimer.current = window.setTimeout(() => useDraftStore.getState().updateText(key, text), 500);
    // an edited file keeps its tab (not replaced as the preview tab)
    useEditorStore.getState().pin(worktree, path);
    if (usePreferences.getState().autoSave === "delay") {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void save("auto"), AUTO_SAVE_DELAY_MS);
    }
  };

  const dirty = useIsDirty(worktree, path);
  // the agent changed the file since these edits started
  const base = useDraftStore((s) => s.drafts[key]?.base);
  const changedOnDisk = base !== undefined && data?.kind === "text" && data.content !== base;

  const startEditAt = useCallback(
    (lineNumber: number, character = 0) => {
      if (!editable) return;
      pendingFocusTarget.current = { line: lineNumber, character };
      if (viewportScroller) {
        const lineEl = viewportScroller.querySelector<HTMLElement>(`[data-line="${lineNumber}"]`);
        const lineOffsetY = lineEl
          ? lineEl.getBoundingClientRect().top - viewportScroller.getBoundingClientRect().top
          : null;
        pendingAnchor.current = {
          line: lineNumber,
          character,
          scrollTop: viewportScroller.scrollTop,
          scrollLeft: viewportScroller.scrollLeft,
          lineOffsetY,
        };
      } else {
        pendingAnchor.current = null;
      }
      activateEdit();
    },
    [editable, viewportScroller, activateEdit],
  );

  return { item, editActive, editorReady, startEditAt, onItemEditChange, dirty, changedOnDisk, save, discard };
}

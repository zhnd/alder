import type { LineAnnotation } from "@pierre/diffs";
import type { EditorChangeEvent, EditorType } from "@pierre/diffs/edit";
import { type CodeViewFileItem, useWorkerPool } from "@pierre/diffs/react";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { type FileContent, keys } from "@/api";
import { evictLargeHighlights, LARGE_HIGHLIGHT_LINES } from "@/lib/highlight-cache";
import { usePreferences } from "@/lib/state/preferences";

import { draftKey, useDraftStore, useIsDirty } from "../../draft-store";
import { useEditorStore } from "../../editor-store";
import { AUTO_SAVE_DELAY_MS, saveDraft } from "../../save";
import type { ViewerHandle } from "../../viewer";

type ChangeEvent = EditorChangeEvent<EditorType, undefined, undefined>;
type Editable = ChangeEvent["editor"];
/** By hand (⌘S: asks before overwriting a file changed on disk), auto-save, or overwrite without asking. */
type SaveMode = "manual" | "auto" | "force";

/** Extract the 1-based line number from a plain click inside code content (ignoring gutters, links and annotations). */
function clickedCodeLine(e: MouseEvent): number | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return null;
  let line: number | null = null;
  for (const node of e.composedPath()) {
    if (!(node instanceof Element)) continue;
    if (
      node.matches(
        "button, a, input, textarea, [data-column-number], [data-gutter-buffer], [data-line-annotation], [data-search-panel]",
      )
    ) {
      return null;
    }
    if (line === null && node.hasAttribute("data-line")) {
      const n = Number(node.getAttribute("data-line"));
      if (Number.isInteger(n) && n > 0) line = n;
    }
  }
  return line;
}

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
  scroller: HTMLElement | null,
  annotations?: LineAnnotation[],
  annotationSig = "",
) {
  const key = draftKey(worktree, path);
  const qc = useQueryClient();
  const pool = useWorkerPool();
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
  const activateEdit = useCallback(() => {
    setEditState((prev) => (prev.key === key && prev.active ? prev : { key, active: true }));
  }, [key]);

  const [item, setItem] = useState<CodeViewFileItem | null>(null);
  const shown = useRef<CodeViewFileItem | null>(null);
  const versionSeq = useRef(0);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const lastSig = useRef(`${path}:${annotationSig}`);
  const pendingFocusLine = useRef<number | null>(null);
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

  // Evict large (>800-line) HAST trees from other files as soon as we navigate away or unmount
  const currentCacheKey = item?.file.cacheKey;
  useEffect(() => {
    evictLargeHighlights(pool, LARGE_HIGHLIGHT_LINES, currentCacheKey);
    return () => {
      evictLargeHighlights(pool, LARGE_HIGHLIGHT_LINES);
    };
  }, [pool, currentCacheKey]);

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

  // Seamless click-to-edit: clicking a code line activates CodeEditor and moves the caret there
  useEffect(() => {
    if (!editable || editActive || !scroller) return;
    const onClick = (e: MouseEvent) => {
      const line = clickedCodeLine(e);
      if (line === null) return;
      pendingFocusLine.current = line;
      activateEdit();
    };
    scroller.addEventListener("click", onClick);
    return () => scroller.removeEventListener("click", onClick);
  }, [editable, editActive, scroller, activateEdit]);

  // Once the lazily activated editor mounts its contenteditable surface, focus the clicked line
  useEffect(() => {
    const line = pendingFocusLine.current;
    if (!item?.edit || line === null || !scroller) return;
    let tries = 0;
    let focusTimer = 0;
    const attempt = () => {
      const ed = handle.current?.getEditor(path);
      const editableRoot = scroller
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector('[contenteditable="true"]');
      if (ed && editableRoot) {
        ed.focus({ lineNumber: line });
        if (scroller.contains(document.activeElement)) {
          pendingFocusLine.current = null;
          return;
        }
      }
      if (++tries >= 60) {
        pendingFocusLine.current = null;
        return;
      }
      focusTimer = window.setTimeout(attempt, 16);
    };
    focusTimer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(focusTimer);
  }, [item, path, handle, scroller]);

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
    const focusLine = (lineNumber: number) => {
      const ed = handle.current?.getEditor(path);
      const editableRoot = scroller
        ?.querySelector("diffs-container")
        ?.shadowRoot?.querySelector('[contenteditable="true"]');
      if (!ed || !editableRoot) {
        pendingFocusLine.current = lineNumber;
        activateEdit();
        return false;
      }
      pendingFocusLine.current = null;
      ed.focus({ lineNumber });
      return scroller ? scroller.contains(document.activeElement) : true;
    };
    if (window.__alderE2EHeadless) window.__alderFocusEditor = focusLine;
    return () => {
      if (useDraftStore.getState().active === active) useDraftStore.getState().setActive(null);
      if (window.__alderFocusEditor === focusLine) delete window.__alderFocusEditor;
    };
  }, [editable, key, path, handle, scroller, save, activateEdit]);

  // auto-save "focus": when the focus leaves the editor (another view, the tree, another app)
  useEffect(() => {
    if (!editable || autoSave !== "focus" || !scroller) return;
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node && scroller.contains(e.relatedTarget))) void save("auto");
    };
    scroller.addEventListener("focusout", onFocusOut);
    return () => scroller.removeEventListener("focusout", onFocusOut);
  }, [editable, autoSave, scroller, save]);

  // a file just created: put the caret in it once its editor is attached.
  // Until the focus is really in the code view: the file tree takes it back
  // to the new row as its name field goes away.
  useEffect(() => {
    if (!item?.edit || !scroller || useDraftStore.getState().focusNext !== key) return;
    // timers, not animation frames: WebKit runs none while the window is covered
    let tries = 0;
    let focusTimer = 0;
    const attempt = () => {
      handle.current?.getEditor(path)?.focus({ lineNumber: 1 });
      if (scroller.contains(document.activeElement) || ++tries >= 60) {
        useDraftStore.setState({ focusNext: null });
        return;
      }
      focusTimer = window.setTimeout(attempt, 16);
    };
    focusTimer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(focusTimer);
  }, [item, key, path, handle, scroller]);

  // leaving with unsaved edits: flush latest text into the persisted draft, and auto-save if enabled
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(draftSyncTimer.current);
      pendingFocusLine.current = null;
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
    },
    [qc, worktree, path, key, handle],
  );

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

  return { item, onItemEditChange, dirty, changedOnDisk, save, discard };
}

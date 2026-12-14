import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { askUser } from "@/lib/dialog";
import { usePreferences } from "@/lib/state/preferences";
import { sharedStorage } from "@/lib/state/storage";

import { isUnder, movedPath } from "./libs";

/** One draft per worktree file. */
export const draftKey = (worktree: string, path: string) => `${worktree}\n${path}`;

/** A file with unsaved edits, persisted across restarts (Hot Exit). */
export type Draft = {
  /** Latest edited text (kept updated on debounce, unmount, and before quit). */
  text: string;
  /** The file as it read when the edits started: a save checks the disk still reads so. */
  base: string;
};

type ActiveEditor = {
  key: string;
  /** Write the file; `auto` (auto-save) skips a file changed on disk instead of asking. */
  save: (auto?: boolean) => Promise<void>;
  getText: () => string;
};

type DraftStore = {
  drafts: Record<string, Draft>;
  /** Keys whose live edits are currently held by a mounted editor in this window (not persisted). */
  mounted: Record<string, true>;
  /** A file whose editor takes the focus once it shows (a new file, to type in at once). */
  focusNext: string | null;
  /** The mounted editor: saves its file (⌘S, the menu's "保存", auto-save) and reads its text. */
  active: ActiveEditor | null;
  /** The first edit since the file read as `base`. */
  markDirty: (key: string, base: string, text: string) => void;
  /** Persist updated editor text into an existing draft. */
  updateText: (key: string, text: string) => void;
  /** Track whether a mounted editor currently owns this draft. */
  setMounted: (key: string, isMounted: boolean) => void;
  /** Flush the mounted active editor's live text into `drafts` (before quit/unload). */
  flushActive: () => void;
  /** Written as `text`: gone when nothing was typed since, else the new starting point. */
  saved: (key: string, text: string, typedSince: boolean) => void;
  /** Discarded. */
  clear: (key: string) => void;
  setActive: (active: ActiveEditor | null) => void;
  /** A file or folder was renamed: drafts of the files in it follow. */
  movePath: (worktree: string, from: string, to: string) => void;
  /** Files or folders were deleted: their drafts go. */
  dropPaths: (worktree: string, paths: string[]) => void;
};

const shared = sharedStorage("drafts");

/**
 * Unsaved edits, persisted via `state/drafts.json` (VS Code Hot Exit style) so
 * quitting with ⌘Q, restarting for an update, or a crash never loses edits.
 * Closing a tab or a window still asks first.
 */
export const useDraftStore = create<DraftStore>()(
  persist(
    (set, get) => {
      const without = <T>(rec: Record<string, T>, key: string) => {
        const { [key]: _, ...rest } = rec;
        return rest;
      };
      return {
        drafts: {},
        mounted: {},
        focusNext: null,
        active: null,
        markDirty: (key, base, text) => {
          const prev = get().drafts[key];
          if (!prev) {
            set({
              drafts: { ...get().drafts, [key]: { text, base } },
              mounted: { ...get().mounted, [key]: true },
            });
          } else if (!get().mounted[key]) {
            set({ mounted: { ...get().mounted, [key]: true } });
          }
        },
        updateText: (key, text) => {
          const draft = get().drafts[key];
          if (draft && draft.text !== text) set({ drafts: { ...get().drafts, [key]: { ...draft, text } } });
        },
        setMounted: (key, isMounted) => {
          const has = !!get().mounted[key];
          if (has === isMounted) return;
          set({ mounted: isMounted ? { ...get().mounted, [key]: true } : without(get().mounted, key) });
        },
        flushActive: () => {
          const { active, drafts } = get();
          if (!active) return;
          const draft = drafts[active.key];
          if (!draft) return;
          const text = active.getText();
          if (text !== draft.text) set({ drafts: { ...drafts, [active.key]: { ...draft, text } } });
        },
        saved: (key, text, typedSince) => {
          const draft = get().drafts[key];
          if (!draft) return;
          set({
            drafts: typedSince ? { ...get().drafts, [key]: { ...draft, base: text } } : without(get().drafts, key),
            mounted: typedSince ? get().mounted : without(get().mounted, key),
          });
        },
        clear: (key) => {
          if (key in get().drafts || key in get().mounted) {
            set({ drafts: without(get().drafts, key), mounted: without(get().mounted, key) });
          }
        },
        setActive: (active) => {
          if (get().active !== active) set({ active });
        },
        movePath: (worktree, from, to) => {
          const prefix = draftKey(worktree, "");
          const { drafts, mounted, active } = get();
          let changed = false;
          const next: Record<string, Draft> = {};
          const nextMounted: Record<string, true> = {};
          for (const [key, draft] of Object.entries(drafts)) {
            const path = key.slice(prefix.length);
            if (!key.startsWith(prefix) || !isUnder(path, from)) {
              next[key] = draft;
              if (mounted[key]) nextMounted[key] = true;
              continue;
            }
            changed = true;
            // the mounted editor's edits: keep their live text, the editor for the new path shows it
            const text = active?.key === key ? active.getText() : draft.text;
            next[draftKey(worktree, movedPath(path, from, to))] = { ...draft, text };
          }
          if (changed) set({ drafts: next, mounted: nextMounted });
        },
        dropPaths: (worktree, paths) => {
          const prefix = draftKey(worktree, "");
          const gone = (key: string) =>
            key.startsWith(prefix) && paths.some((p) => isUnder(key.slice(prefix.length), p));
          const { drafts, mounted } = get();
          if (!Object.keys(drafts).some(gone)) return;
          set({
            drafts: Object.fromEntries(Object.entries(drafts).filter(([key]) => !gone(key))),
            mounted: Object.fromEntries(Object.entries(mounted).filter(([key]) => !gone(key))),
          });
        },
      };
    },
    {
      name: "drafts",
      version: 1,
      storage: shared.storage,
      partialize: (s) => ({ drafts: s.drafts }),
    },
  ),
);

shared.listen(useDraftStore);

/** Whether a worktree file has unsaved edits. */
export const useIsDirty = (worktree: string | null, path: string) =>
  useDraftStore((s) => !!worktree && draftKey(worktree, path) in s.drafts);

/**
 * Before closing files: when some have unsaved edits, ask whether to discard
 * them; `true` when closing may go on (and their drafts are dropped). With
 * auto-save on, the shown file is not asked about: its editor saves it as it
 * goes away (and keeps it as a draft if the disk changed meanwhile).
 */
export async function confirmDiscard(worktree: string, paths: string[]): Promise<boolean> {
  const { drafts, active, clear } = useDraftStore.getState();
  const autoSave = usePreferences.getState().autoSave !== "off";
  const dirty = paths.filter((p) => {
    const key = draftKey(worktree, p);
    return key in drafts && !(autoSave && active?.key === key);
  });
  if (!dirty.length) return true;
  const names = dirty.map((p) => p.split("/").pop()).join("、");
  const ok = await askUser(`${names} 有未保存的修改，关闭后会丢失。`, {
    title: "放弃未保存的修改？",
    kind: "warning",
    okLabel: "放弃修改",
    cancelLabel: "取消",
  });
  if (ok) for (const p of dirty) clear(draftKey(worktree, p));
  return ok;
}

/**
 * Closing the window with unsaved edits asks first; with auto-save on, the
 * shown file is saved first. Also flushes active editor text on `pagehide` so
 * unexpected reloads never lose recent keystrokes.
 */
export function useGuardWindowClose() {
  useEffect(() => {
    const onHide = () => useDraftStore.getState().flushActive();
    window.addEventListener("pagehide", onHide);
    const win = getCurrentWindow();
    const stop = win.onCloseRequested(async (event) => {
      useDraftStore.getState().flushActive();
      if (!Object.keys(useDraftStore.getState().drafts).length) return;
      event.preventDefault();
      const { active } = useDraftStore.getState();
      if (active && usePreferences.getState().autoSave !== "off") await active.save(true);
      const count = Object.keys(useDraftStore.getState().drafts).length;
      const ok =
        !count ||
        (await askUser(`有 ${count} 个文件的修改还没保存，关闭窗口后会丢失。`, {
          title: "放弃未保存的修改？",
          kind: "warning",
          okLabel: "放弃并关闭",
          cancelLabel: "取消",
        }));
      if (!ok) return;
      useDraftStore.setState({ drafts: {}, mounted: {} });
      void win.close();
    });
    return () => {
      window.removeEventListener("pagehide", onHide);
      void stop.then((unlisten) => unlisten());
    };
  }, []);
}

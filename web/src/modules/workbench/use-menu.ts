"use client";

import { getCurrentWindow } from "@tauri-apps/api/window";
import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { api } from "@/api";
import { askUser } from "@/lib/dialog";
import { useLocationStore, useNavigate } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useDefinitionStore } from "@/modules/files/definition";
import { confirmDiscard, useDraftStore } from "@/modules/files/draft-store";
import { useEditorStore } from "@/modules/files/editor-store";
import { useQuickOpenStore } from "@/modules/files/quick-open-store";
import { useCommitHistoryContext } from "@/modules/git/navigation";
import { useSettingsStore } from "@/modules/settings/settings-store";

import { useAddProject } from "./hooks/use-add-project";
import { useLivePause } from "./live-pause-store";
import { useGoTo } from "./navigation";
import { usePickerStore } from "./picker-store";
import { useCloseWorktreeTabs } from "./use-close-worktree-tabs";
import { useWorktree } from "./worktree";
import { useWorktreeTabs } from "./worktree-tabs-store";

/**
 * The menu bar's page commands (`windows.rs` sends them to the focused
 * window): quick open (⌘P), open a project from the folder dialog (⌘O),
 * settings (⌘,), pausing or resuming live updates (⌘⇧L), saving the edited
 * file (⌘S), and smart close
 * tab / dialog / window (⌘W).
 */
export function useMenu() {
  const pathname = usePathname();
  const navigate = useNavigate();
  const { project, worktree } = useWorktree();
  const goTo = useGoTo();
  const closeWorktreeTabs = useCloseWorktreeTabs();
  const adder = useAddProject((p) => goTo({ project: p.id }));

  const closeCurrent = async () => {
    if (useSettingsStore.getState().open) {
      useSettingsStore.getState().setOpen(false);
      return;
    }
    if (useQuickOpenStore.getState().open) {
      useQuickOpenStore.getState().setOpen(false);
      return;
    }
    const picker = usePickerStore.getState();
    if (picker.projectOpen) {
      picker.setProjectOpen(false);
      return;
    }
    if (picker.worktreeOpen) {
      picker.setWorktreeOpen(false);
      return;
    }
    if (useDefinitionStore.getState().definitions !== null) {
      useDefinitionStore.getState().closeDefinitions();
      return;
    }
    const params = useLocationStore.getState().params;
    const dialogOpen =
      Boolean(params.commit) ||
      (Boolean(params.revision) && Boolean(params.detailPath)) ||
      (Boolean(params.compare) && Boolean(params.detailPath));
    if (dialogOpen) {
      useCommitHistoryContext.getState().set(null);
      navigate({ commit: null, commitTree: null, detailPath: null, revision: null });
      return;
    }
    if (useDefinitionStore.getState().references !== null) {
      useDefinitionStore.getState().closeReferences();
      return;
    }
    if (worktree && (pathname === "/" || pathname === "/search") && params.path) {
      if (!(await confirmDiscard(worktree, [params.path]))) return;
      const store = useEditorStore.getState();
      const tabs = store.byWorktree[worktree]?.tabs ?? [];
      const i = tabs.findIndex((t) => t.path === params.path);
      store.close(worktree, params.path);
      const rest = tabs.filter((t) => t.path !== params.path);
      const next = i >= 0 ? (rest[Math.min(i, rest.length - 1)]?.path ?? null) : null;
      navigate({ path: next, line: null, oldPath: null, diff: null, source: null });
      return;
    }
    if (project && worktree) {
      const open = useWorktreeTabs.getState().open[project] ?? [];
      if (open.length > 1) {
        closeWorktreeTabs([worktree]);
        return;
      }
    }
    void getCurrentWindow().close();
  };

  const quitApp = async () => {
    const store = useDraftStore.getState();
    store.flushActive();
    if (store.active && usePreferences.getState().autoSave !== "off") {
      await store.active.save(true);
    }
    useDraftStore.getState().flushActive();
    const count = Object.keys(useDraftStore.getState().drafts).length;
    if (count > 0) {
      const ok = await askUser(`有 ${count} 个文件的修改尚未保存。退出时会自动暂存草稿，下次打开 Alder 时恢复。`, {
        title: "退出 Alder？",
        kind: "warning",
        okLabel: "退出（保留草稿）",
        cancelLabel: "取消",
      });
      if (!ok) return;
    }
    // Let any final persist write reach state_set before flushing & exiting
    await new Promise((r) => window.setTimeout(r, 30));
    void api.quitApp();
  };

  const run = useEffectEvent((id: string) => {
    if (id === "quit") void quitApp();
    else if (id === "settings") {
      useQuickOpenStore.getState().setOpen(false);
      useSettingsStore.getState().show();
    } else if (id === "open-project") adder.actions.find((a) => a.key === "pick" && !a.disabled)?.run();
    else if (id === "close-tab") void closeCurrent();
    else if (id === "save") useDraftStore.getState().active?.save();
    else if (!worktree) return;
    else if (id === "quick-open") {
      useSettingsStore.getState().setOpen(false);
      useQuickOpenStore.getState().show();
    } else if (id === "toggle-live") {
      const live = useLivePause.getState();
      if (live.paused) live.resume();
      else live.pause();
    }
  });

  useEffect(() => {
    const stop = api.onMenu(run);
    return () => void stop.then((unlisten) => unlisten());
  }, []);
}

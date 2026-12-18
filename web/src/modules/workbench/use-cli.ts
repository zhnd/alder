"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";

import { api, type CliIntent } from "@/api";
import { locationString, useOpenLocation } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useEditorStore } from "@/modules/files/editor-store";

import { useProjectTabs } from "./project-tabs-store";
import { projectId, useProjects } from "./projects-store";
import { pickCliWorktree, resolveCliTarget } from "./use-cli-libs";
import { useWorktreeTabs } from "./worktree-tabs-store";

/**
 * Picks up CLI launch intents (`alder [path]`, `alder changes`, `alder open
 * <file>[:line]`, `alder blame <file>[:line]`, `alder log [sha]`) both on
 * initial startup and when a second process forwards arguments via
 * `tauri-plugin-single-instance`.
 *
 * Returns `checking` while the initial startup intent check/application is in
 * flight so `useDefaultWorktree()` never races and overwrites a CLI target.
 */
export function useCliIntent(onApplied?: () => void): { checking: boolean } {
  const openLocation = useOpenLocation();
  const [checking, setChecking] = useState(true);

  const applyIntent = useEffectEvent(async (intent: CliIntent, history: "push" | "replace") => {
    try {
      const proj = await api.project(intent.dir);
      const id = projectId(proj.path);
      useProjects.getState().add(proj.path);
      useProjectTabs.getState().add(id);

      const list = await api.worktrees(proj.path);
      const targetWorktree = pickCliWorktree(list, intent.dir, proj.path);
      useWorktreeTabs.getState().add(id, targetWorktree);

      const { route, params, relPath, enableBlame } = resolveCliTarget(intent, id, targetWorktree, proj.git);
      if (enableBlame) usePreferences.getState().set("blame", true);
      if (relPath) useEditorStore.getState().pin(targetWorktree, relPath);

      onApplied?.();
      openLocation(locationString(route, params), history);
    } catch (e) {
      toast.error("命令行打开失败", { description: e instanceof Error ? e.message : String(e) });
    }
  });

  useEffect(() => {
    let active = true;
    void api
      .takeCliIntent()
      .then(async (intent) => {
        if (active && intent) await applyIntent(intent, "replace");
      })
      .catch(() => {})
      .finally(() => {
        if (active) setChecking(false);
      });
    const stop = api.onCliOpen((intent) => {
      if (active) void applyIntent(intent, "push");
    });
    return () => {
      active = false;
      void stop.then((unlisten) => unlisten());
    };
  }, []);

  return { checking };
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";
import { toast } from "sonner";

import { api, type CliIntent } from "@/api";
import { useLocationStore } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useEditorStore } from "@/modules/files/editor-store";

import { useProjectTabs } from "./project-tabs-store";
import { projectId, useProjects } from "./projects-store";
import { useWorktreeTabs } from "./worktree-tabs-store";

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

function relativeTo(root: string, file: string): string | null {
  const r = normalizeSlashes(root);
  const f = normalizeSlashes(file);
  if (f.startsWith(`${r}/`)) return f.slice(r.length + 1);
  return null;
}

/**
 * Picks up CLI launch intents (`alder [path]`, `alder changes`, `alder open
 * <file>[:line]`, `alder blame <file>[:line]`, `alder log [sha]`) both on
 * initial startup and when a second process forwards arguments via
 * `tauri-plugin-single-instance`.
 */
export function useCliIntent() {
  const router = useRouter();

  const applyIntent = useEffectEvent(async (intent: CliIntent) => {
    try {
      const proj = await api.project(intent.dir);
      const id = projectId(proj.path);
      useProjects.getState().add(proj.path);
      useProjectTabs.getState().add(id);

      const list = await api.worktrees(proj.path);
      const dirNorm = normalizeSlashes(intent.dir);
      // Pick the deepest matching non-bare worktree containing `intent.dir`
      const matched = list
        .filter((w) => !w.bare)
        .filter((w) => {
          const wNorm = normalizeSlashes(w.path);
          return dirNorm === wNorm || dirNorm.startsWith(`${wNorm}/`);
        })
        .sort((a, b) => b.path.length - a.path.length)[0];
      const targetWorktree =
        matched?.path ?? list.find((w) => w.is_main && !w.bare)?.path ?? list.find((w) => !w.bare)?.path ?? proj.path;
      useWorktreeTabs.getState().add(id, targetWorktree);

      const relPath = intent.file ? relativeTo(targetWorktree, intent.file) : null;
      const params: Record<string, string> = { project: id, worktree: targetWorktree };

      let route = "/";
      if (intent.kind === "changes" && proj.git) {
        route = "/changes";
      } else if (intent.kind === "log" && proj.git) {
        route = "/git";
        if (intent.sha) params.commit = intent.sha;
      } else if (relPath) {
        params.path = relPath;
        if (intent.line && intent.line > 0) params.line = String(intent.line);
        if (intent.kind === "blame" && proj.git) {
          usePreferences.getState().set("blame", true);
        }
        useEditorStore.getState().pin(targetWorktree, relPath);
      }

      useLocationStore.getState().replaceAll(params);
      router.push(route, { scroll: false });
    } catch (e) {
      toast.error("命令行打开失败", { description: e instanceof Error ? e.message : String(e) });
    }
  });

  useEffect(() => {
    let active = true;
    void api.takeCliIntent().then((intent) => {
      if (active && intent) void applyIntent(intent);
    });
    const stop = api.onCliOpen((intent) => {
      if (active) void applyIntent(intent);
    });
    return () => {
      active = false;
      void stop.then((unlisten) => unlisten());
    };
  }, []);
}

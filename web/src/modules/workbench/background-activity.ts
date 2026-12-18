"use client";

import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { api, type ChangeEvent } from "@/api";
import { useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";

import {
  type BackgroundActivity,
  clearBackgroundActivity,
  DEFAULT_QUIET_MS,
  getBackgroundActivitySnapshot,
  MAX_BACKGROUND_WATCHES,
  noteBackgroundActivity,
  subscribeBackgroundActivity,
} from "./background-activity-state";

export type { BackgroundActivity, BackgroundActivityState } from "./background-activity-state";
export { clearBackgroundActivity } from "./background-activity-state";

const EMPTY_ACTIVITIES: Readonly<Record<string, BackgroundActivity>> = Object.freeze({});
const NOOP_SUBSCRIBE = () => () => {};
const GET_EMPTY_ACTIVITIES = () => EMPTY_ACTIVITIES;

/** Read the current map of inactive worktree activity states; pass `enabled = false` when closed to avoid re-renders. */
export function useBackgroundActivities(enabled = true): Readonly<Record<string, BackgroundActivity>> {
  return useSyncExternalStore(
    enabled ? subscribeBackgroundActivity : NOOP_SUBSCRIBE,
    enabled ? getBackgroundActivitySnapshot : GET_EMPTY_ACTIVITIES,
    GET_EMPTY_ACTIVITIES,
  );
}

/**
 * Watch inactive open worktree tabs at zero git-status cost: only receives
 * filtered notify events over Tauri's channel, marks the tab as editing ->
 * ready after a brief quiet period, and surfaces a non-intrusive toast with
 * a one-click jump action. Never runs `git status` or invalidates queries.
 */
export function useBackgroundWorktreeWatches(
  inactiveTabs: { path: string; label: string }[],
  activeWorktree: string | null,
  onSelect: (path: string) => void,
) {
  // Visiting a worktree clears its unseen activity badge immediately
  useEffect(() => {
    if (activeWorktree) clearBackgroundActivity(activeWorktree);
  }, [activeWorktree]);

  const capped = inactiveTabs.slice(0, MAX_BACKGROUND_WATCHES);
  const key = capped.map((t) => `${t.path}\0${t.label}`).join("\n");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` tracks the exact watched tab set and labels
  useEffect(() => {
    if (capped.length === 0) return;
    let stopped = false;
    const stops: (() => void)[] = [];
    const quietMs =
      typeof window !== "undefined"
        ? ((window as unknown as { __alderBgQuietMs?: number }).__alderBgQuietMs ?? DEFAULT_QUIET_MS)
        : DEFAULT_QUIET_MS;

    for (const tab of capped) {
      const wt = tab.path;
      const label = tab.label;
      const onEvent = (ev: ChangeEvent) => {
        if (stopped) return;
        if (ev.scope === "files" && ev.paths && ev.paths.length > 0) {
          useReviewedStore.getState().stalePaths(wt, ev.paths);
          useCommentsStore.getState().markFileTouched(wt, ev.paths);
        } else if (ev.scope === "resync" || ev.paths === null) {
          useReviewedStore.getState().staleAll(wt);
        }
        noteBackgroundActivity(wt, ev.scope, ev.paths, {
          quietMs,
          onReady: (info) => {
            if (stopped) return;
            const detail =
              info.files > 0
                ? `${info.files} 个文件有新改动${info.gitChanged ? "，且有新提交/暂存" : ""}`
                : "Git 状态有更新";
            toast(`${label} 已有新改动`, {
              id: `bg-ready:${wt}`,
              description: detail,
              action: { label: "切换查看", onClick: () => onSelect(wt) },
            });
          },
        });
      };

      api.watch(wt, onEvent).then(
        (stop) => {
          if (stopped) stop();
          else stops.push(stop);
        },
        () => {
          // Inactive worktree might be gone or hit OS watch limit: stay quiet
        },
      );
    }

    return () => {
      stopped = true;
      for (const stop of stops) stop();
    };
  }, [key]);
}

"use client";

import { type Query, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type ChangeEvent, keys } from "@/api";
import { useCommentsStore } from "@/modules/changes/comments-store";
import { useReviewedStore } from "@/modules/changes/reviewed-store";
import { recordTouches } from "./activity";
import { useConnection } from "./connection-store";
import { useLivePause } from "./live-pause-store";

/** Query roots that hold megabytes of paths, file contents, diffs, or patches. */
const HEAVY_QUERY_ROOTS = new Set([
  "paths",
  "fuzzyPaths",
  "file",
  "fileSymbols",
  "diff",
  "lineChanges",
  "patch",
  "commit",
  "commitFileDiff",
  "compare",
  "compareFileDiff",
  "blame",
  "search",
  "log",
  "quickOpenCommits",
  "show",
  "treeEntries",
  "checkpointDiff",
  "fileHistory",
  "lineHistory",
]);

/** Drop inactive caches after the window stays hidden or unfocused this long so idle windows shrink cleanly. */
const IDLE_TRIM_MS = 30_000;
/** Reclaim departed worktree caches shortly after child views detach their observers. */
const WORKTREE_LEAVE_TRIM_MS = 5_000;

/**
 * Subscribe to the worktree's change stream and invalidate exactly the
 * queries an event can affect. Only *active* queries refetch, so a change to a
 * file you are not looking at costs one small `changes` request.
 */
export function useWorktreeEvents(worktree: string | null) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!worktree) return;
    const { setLive } = useConnection.getState();
    setLive(true);
    let unwatch: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    // Changes the stream did not name one by one may touch any reviewed file.
    const staleReviewed = () => useReviewedStore.getState().staleAll(worktree);
    // While the reader paused updates, note what changed instead of refreshing it.
    const held = (paths: string[] | null) => {
      const pause = useLivePause.getState();
      if (!pause.paused) return false;
      pause.note(paths);
      return true;
    };

    const invalidateAll = () => {
      staleReviewed();
      if (held(null)) return;
      for (const k of [
        "paths",
        "fuzzyPaths",
        "file",
        "fileSymbols",
        "changes",
        "checkpointDiff",
        "diff",
        "lineChanges",
        "search",
      ]) {
        qc.invalidateQueries({ queryKey: [k, worktree] });
      }
    };

    // Resuming refreshes everything of this worktree that was held back; only active queries refetch.
    const unsubscribePause = useLivePause.subscribe((s, prev) => {
      if (prev.paused && !s.paused && (prev.pending.length > 0 || prev.pendingOther)) {
        qc.invalidateQueries({ predicate: (q) => q.queryKey[1] === worktree });
      }
    });

    const onEvent = (ev: ChangeEvent) => {
      if (ev.scope === "resync" || ev.paths === null) return invalidateAll();

      if (ev.scope === "git") {
        if (held(null)) return;
        // commit / add / checkout: status and HEAD-side of diffs move
        qc.invalidateQueries({ queryKey: keys.changes(worktree) });
        qc.invalidateQueries({ queryKey: ["checkpointDiff", worktree] });
        qc.invalidateQueries({ queryKey: ["diff", worktree] });
        qc.invalidateQueries({ queryKey: ["lineChanges", worktree] });
        // new commits / moved refs
        qc.invalidateQueries({ queryKey: ["log", worktree] });
        qc.invalidateQueries({ queryKey: ["compare", worktree] });
        qc.invalidateQueries({ queryKey: ["forkPoint", worktree] });
        qc.invalidateQueries({ queryKey: ["repo", worktree] }); // ahead / behind upstream
        for (const k of ["branches", "remoteBranches", "tags", "stashes", "reflog", "contributors"]) {
          qc.invalidateQueries({ queryKey: [k, worktree] });
        }
        qc.invalidateQueries({ queryKey: ["lineHistory", worktree] });
        qc.invalidateQueries({ queryKey: ["fileHistory", worktree] });
        qc.invalidateQueries({ queryKey: ["blame", worktree] });
        return;
      }

      recordTouches(worktree, ev.paths);
      useReviewedStore.getState().stalePaths(worktree, ev.paths);
      useCommentsStore.getState().markFileTouched(worktree, ev.paths);
      if (held(ev.paths)) return;
      qc.invalidateQueries({ queryKey: ["compare", worktree] }); // worktree side of a compare moved
      qc.invalidateQueries({ queryKey: keys.changes(worktree) });
      qc.invalidateQueries({ queryKey: ["checkpointDiff", worktree] });
      qc.invalidateQueries({ queryKey: keys.paths(worktree) }); // cached by the app unless files appeared/vanished
      qc.invalidateQueries({ queryKey: ["fuzzyPaths", worktree] });
      qc.invalidateQueries({ queryKey: ["search", worktree] });
      for (const p of ev.paths) {
        qc.invalidateQueries({ queryKey: keys.file(worktree, p) });
        qc.invalidateQueries({ queryKey: keys.fileSymbols(worktree, p) });
        qc.invalidateQueries({ queryKey: keys.diff(worktree, p) });
        qc.invalidateQueries({ queryKey: keys.lineChanges(worktree, p) });
        // Prefix-match all blame variants for this file (ignoreRevs true/false, revisions)
        qc.invalidateQueries({ queryKey: ["blame", worktree, p] });
      }
    };

    // Nobody watched this worktree before now (another worktree's tab was shown, the app was
    // closed): what was read before `since` may be out of date, and reviewed files may have
    // changed meanwhile. Refetch the former (active queries only), ask the app about the latter.
    const catchUp = (since: number) => {
      const old = (q: Query) =>
        q.queryKey[1] === worktree && q.state.dataUpdatedAt > 0 && q.state.dataUpdatedAt < since;
      if (qc.getQueryCache().findAll({ predicate: old }).length > 0 && !held(null)) {
        qc.invalidateQueries({ predicate: old });
      }
      const reviewed = useReviewedStore.getState().byWorktree[worktree]?.paths ?? [];
      if (reviewed.length === 0) return;
      api.snapshotsChanged(worktree, reviewed).then(
        (changed) => {
          if (!stopped && changed.length > 0) useReviewedStore.getState().stalePaths(worktree, changed);
        },
        () => {},
      );
    };

    // Watching can fail to start (the worktree is being removed, the system's watch limit): try again.
    // After a gap anything may have changed, git included; only active queries refetch.
    let failed = false;
    const connect = () => {
      const since = Date.now();
      api.watch(worktree, onEvent).then(
        (stop) => {
          if (stopped) return stop();
          unwatch = stop;
          setLive(true);
          if (failed) {
            staleReviewed();
            if (!held(null)) qc.invalidateQueries();
          } else {
            catchUp(since);
          }
        },
        () => {
          failed = true;
          setLive(false);
          retry = setTimeout(() => {
            if (!stopped) connect();
          }, 3_000);
        },
      );
    };
    connect();

    const trimInactive = (onlyWorktree?: string) => {
      qc.removeQueries({
        predicate: (q) =>
          q.getObserversCount() === 0 &&
          (onlyWorktree === undefined || q.queryKey[1] === onlyWorktree) &&
          typeof q.queryKey[0] === "string" &&
          HEAVY_QUERY_ROOTS.has(q.queryKey[0]),
      });
    };

    // On macOS, a window behind other apps or on a second monitor stays `visibilityState === "visible"`
    // indefinitely; trim inactive queries after 60s of either hiding or losing focus.
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleIdleTrim = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => trimInactive(), IDLE_TRIM_MS);
    };
    const cancelIdleTrim = () => {
      clearTimeout(idleTimer);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") scheduleIdleTrim();
      else if (document.hasFocus()) cancelIdleTrim();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", scheduleIdleTrim);
    window.addEventListener("focus", cancelIdleTrim);

    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", scheduleIdleTrim);
      window.removeEventListener("focus", cancelIdleTrim);
      clearTimeout(idleTimer);
      unsubscribePause();
      useLivePause.getState().reset();
      clearTimeout(retry);
      unwatch?.();
      setLive(true);
      // Parent effect cleanup runs *before* child views detach their query observers on a worktree switch,
      // so immediate `trimInactive()` sees observers still attached. Schedule a delayed sweep for the
      // departed worktree so multi-MB path lists, diffs, and logs are actually reclaimed once detached.
      trimInactive();
      setTimeout(() => trimInactive(worktree), WORKTREE_LEAVE_TRIM_MS);
    };
  }, [worktree, qc]);
}

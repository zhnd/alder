"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { useNavHistory } from "./nav-history";

/** A parameter's new value; `null` (or "") removes it. */
export type LocationChanges = Record<string, string | null | undefined>;

type LocationStore = {
  /**
   * What this window shows besides the view (the route): the project, the
   * worktree, the open file, the commit in the dialog, ... Each module owns
   * its names and reads them through its own hook.
   */
  params: Record<string, string>;
  /** Change some parameters, keeping the others. */
  apply: (changes: LocationChanges) => void;
  /** Replace every parameter (switching worktree, restoring a saved page). */
  replaceAll: (params: Record<string, string>) => void;
};

/**
 * Where this window is, kept out of the address bar: the address shows only
 * the view. Saved in sessionStorage, which belongs to one window, so a
 * reload keeps the place and two windows can look at different worktrees.
 * A new window starts from the last place saved (the workbench's session
 * store).
 */
export const useLocationStore = create<LocationStore>()(
  persist(
    (set, get) => ({
      params: {},
      apply: (changes) => {
        const next = applyChanges(get().params, changes);
        if (next) set({ params: next });
      },
      replaceAll: (params) => set({ params }),
    }),
    { name: "alder-location", version: 1, storage: createJSONStorage(() => sessionStorage) },
  ),
);

/** The parameters with some changed, or null when nothing changes. */
function applyChanges(params: Record<string, string>, changes: LocationChanges): Record<string, string> | null {
  let next: Record<string, string> | null = null;
  for (const [name, value] of Object.entries(changes)) {
    const current = params[name];
    if (value == null || value === "") {
      if (current === undefined) continue;
      next ??= { ...params };
      delete next[name];
    } else if (current !== value) {
      next ??= { ...params };
      next[name] = value;
    }
  }
  return next;
}

/** One parameter of this window's location; re-renders only when it changes. */
export const useLocationParam = (name: string): string | null => useLocationStore((s) => s.params[name] ?? null);

/** A route and parameters as one string, the form saved pages are kept in. */
export function locationString(route: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  return query ? `${route}?${query}` : route;
}

function parseLocation(saved: string): { route: string; params: Record<string, string> } {
  const [route, query = ""] = saved.split("?");
  return { route: route || "/", params: Object.fromEntries(new URLSearchParams(query)) };
}

function historyKey(route: string, params: Record<string, string>): string {
  // omit transient dialog parameters so back/forward returns to the view underneath
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (
      k === "commit" ||
      k === "commitTree" ||
      k === "detailPath" ||
      k === "revision" ||
      k === "compare" ||
      k === "compareTo" ||
      k === "compareMode" ||
      k === "committedOnly"
    )
      continue;
    clean[k] = v;
  }
  return locationString(route, clean);
}

/**
 * Go somewhere: change some parameters and, when given, switch to another
 * view. Records a jump history entry for ⌃- / ⌃⇧- whenever the main location
 * changes.
 */
export function useNavigate() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (changes: LocationChanges, route: string = pathname) => {
      const before = historyKey(pathname, useLocationStore.getState().params);
      useLocationStore.getState().apply(changes);
      const after = historyKey(route, useLocationStore.getState().params);
      if (before !== after) useNavHistory.getState().record(before, after);
      if (route !== pathname) router.push(route, { scroll: false });
    },
    [router, pathname],
  );
}

/** Go to a saved location (see `locationString`), replacing every parameter. */
export function useOpenLocation() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (saved: string, history: "push" | "replace" = "push") => {
      const { route, params } = parseLocation(saved);
      const before = historyKey(pathname, useLocationStore.getState().params);
      useLocationStore.getState().replaceAll(params);
      const after = historyKey(route, params);
      if (history === "push" && before !== after) useNavHistory.getState().record(before, after);
      if (route !== pathname) router[history](route, { scroll: false });
    },
    [router, pathname],
  );
}

/** Step backward (-1) or forward (1) through this window's jump history. */
export function useHistoryStep() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (dir: -1 | 1) => {
      const target = useNavHistory.getState().step(dir);
      if (!target) return false;
      const { route, params } = parseLocation(target);
      useLocationStore.getState().replaceAll(params);
      if (route !== pathname) router.replace(route, { scroll: false });
      return true;
    },
    [router, pathname],
  );
}

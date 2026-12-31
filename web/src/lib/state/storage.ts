import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useState } from "react";
import type { Mutate, StoreApi } from "zustand";
import { createJSONStorage, type StateStorage } from "zustand/middleware";

import type { StateEntry, StateSetResult } from "@/api";
import { call } from "@/api/client";

/**
 * Where the persisted stores live: the app's data folder, one JSON file per
 * store, named after the store's `name` and holding its JSON (zustand
 * `persist` + `createJSONStorage`, as in the zustand docs' custom storage
 * example). The app reads them all at start and writes a store shortly
 * after it changes (crates/alder/src/state.rs).
 */

// one call at start for every store, made on first use: importing this module (as the build does) calls nothing.
// Release the bulk startup snapshot shortly after hydration settles so large stores (e.g. drafts) are not retained twice.
let saved: Promise<Record<string, StateEntry>> | null = null;
const loadAll = () => {
  if (!saved) {
    saved = call<Record<string, StateEntry>>("state_load").then((all) => {
      if (typeof window !== "undefined") {
        window.setTimeout(() => {
          saved = null;
        }, 10_000);
      }
      return all;
    });
  }
  return saved;
};
const loaded = new Set<string>();
const revs = new Map<string, number>();
const lastValue = new Map<string, string>();
const pendingWrites = new Map<string, number>();
const deferredRehydrate = new Set<string>();
const rehydrators = new Map<string, () => void>();

const appStorage: StateStorage = {
  getItem: async (name) => {
    if (!loaded.has(name)) {
      const all = await loadAll();
      loaded.add(name);
      const entry = all[name];
      if (entry) {
        revs.set(name, entry.rev);
        lastValue.set(name, entry.value);
      }
      return entry?.value ?? null;
    }
    // read again (another window saved it or a concurrent write merged): what the app holds now
    const entry = await call<StateEntry | null>("state_get", { name });
    if (entry) {
      revs.set(name, entry.rev);
      lastValue.set(name, entry.value);
    } else {
      revs.delete(name);
      lastValue.delete(name);
    }
    return entry?.value ?? null;
  },
  setItem: async (name, value) => {
    // Skip no-op persists triggered by non-persisted fields (excluded by partialize)
    if (lastValue.get(name) === value) return;
    const prevValue = lastValue.get(name);
    lastValue.set(name, value);
    const base_rev = revs.get(name) ?? null;
    pendingWrites.set(name, (pendingWrites.get(name) ?? 0) + 1);
    let res: StateSetResult | null = null;
    try {
      res = await call<StateSetResult>("state_set", { name, value, base_rev });
      if (res.merged) deferredRehydrate.add(name);
    } catch (err) {
      if (prevValue === undefined) lastValue.delete(name);
      else lastValue.set(name, prevValue);
      throw err;
    } finally {
      const left = (pendingWrites.get(name) ?? 1) - 1;
      if (left <= 0) pendingWrites.delete(name);
      else pendingWrites.set(name, left);
      if (left <= 0) {
        if (deferredRehydrate.delete(name)) rehydrators.get(name)?.();
        else if (res) revs.set(name, Math.max(revs.get(name) ?? 0, res.rev));
      }
    }
  },
  removeItem: async (name) => {
    await call<void>("state_remove", { name });
    revs.delete(name);
    lastValue.delete(name);
  },
};

// the static export renders the pages once at build time, outside the app: no storage there (zustand skips it)
export const storage = createJSONStorage(() => {
  if (typeof window === "undefined") throw new Error("no saved state outside the app");
  return appStorage;
});

type PersistedStore<T> = Mutate<StoreApi<T>, [["zustand/persist", unknown]]>;

/** The app tells every window when one saves a store (state.rs `StateChanged`). */
type StateChanged = { name: string; source: string; rev: number };

/**
 * Storage for a store shared by every window: after a window saves the
 * store, the others read it again, and concurrent saves from different
 * windows merge by JSON structure on the Rust side rather than overwriting.
 * Call `listen` with the store once it is created.
 */
export function sharedStorage(name: string) {
  return {
    storage,
    listen: <T>(store: PersistedStore<T>) => {
      if (typeof window === "undefined") return;
      rehydrators.set(name, () => {
        void store.persist.rehydrate();
      });
      const self = getCurrentWebview().label;
      void listen<StateChanged>("state-changed", ({ payload }) => {
        if (payload.name !== name || payload.source === self) return;
        if ((pendingWrites.get(name) ?? 0) > 0) {
          deferredRehydrate.add(name);
          return;
        }
        if (payload.rev > (revs.get(name) ?? 0)) void store.persist.rehydrate();
      });
    },
  };
}

/**
 * Whether a store has loaded its saved state the first time (the zustand
 * docs' `useHydration`). Loading is asynchronous, so a store is not hydrated
 * at the first render. Later re-reads (settings changed in another window)
 * must not unmount the app, so there is no `onHydrate`.
 */
export function useHydrated<T>(store: PersistedStore<T>) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    const unsubFinish = store.persist.onFinishHydration(() => setHydrated(true));
    setHydrated(store.persist.hasHydrated());
    return unsubFinish;
  }, [store]);
  return hydrated;
}

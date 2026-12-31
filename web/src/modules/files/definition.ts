"use client";

import { useCallback, useRef } from "react";
import { create } from "zustand";
import { api, type DefinitionHit, type ReferencesResult } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { focusSearch, updateSearch, useSearchStore } from "@/modules/search/search-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";

import type { AnchorPoint } from "./nav-libs";
import { CLOSE_DETAIL, useOpenFile } from "./navigation";

export type NavLocation = {
  path: string;
  /** 1-based line number (0 if unavailable). */
  line: number;
  /** 0-based UTF-16 character offset within `line`. */
  col: number;
  /** Clicked token text (fallback / initial label). */
  token: string;
  /** Optional unsaved or historical file content; omit for on-disk files. */
  content?: string | null;
  /** Viewport pointer coordinates of the triggering click, for cursor-anchored popovers. */
  anchor?: AnchorPoint;
};

export type DefinitionPopupState = {
  worktree: string;
  name: string;
  origin: NavLocation;
  /** Candidate definitions; null while loading. */
  candidates: DefinitionHit[] | null;
};

export type ReferencesPanelState = {
  worktree: string;
  name: string;
  origin: NavLocation;
  /** Reference results; null while loading. */
  result: ReferencesResult | null;
  /** Monotonic counter so re-triggering references on the same symbol resets panel view state cleanly. */
  requestId: number;
};

export type F4Owner = "references" | "search";

type DefinitionStore = {
  /** Transient cursor-anchored popover for disambiguating 0 or multiple definitions. */
  definitions: DefinitionPopupState | null;
  /** Persistent right-side inspector drawer for browsing references across files. */
  references: ReferencesPanelState | null;
  /** Session-preserved drawer width & import filter preference. */
  panelWidth: number;
  hideImports: boolean;
  /** Which result list currently owns global F4 / Shift+F4 stepping when both `/search` and `ReferencesPanel` exist. */
  f4Owner: F4Owner;
  showDefinitions: (worktree: string, name: string, origin: NavLocation, candidates: DefinitionHit[] | null) => void;
  closeDefinitions: () => void;
  showReferences: (worktree: string, name: string, origin: NavLocation, result: ReferencesResult | null) => void;
  updateReferences: (requestId: number, name: string, result: ReferencesResult) => void;
  closeReferences: () => void;
  setPanelWidth: (width: number) => void;
  toggleHideImports: () => void;
  claimF4: (owner: F4Owner) => void;
};

let nextRequestId = 1;

/** Symbol navigation UI state: transient definition popover + persistent references drawer. */
export const useDefinitionStore = create<DefinitionStore>()((set, get) => ({
  definitions: null,
  references: null,
  panelWidth: 360,
  hideImports: false,
  f4Owner: "search",
  showDefinitions: (worktree, name, origin, candidates) => set({ definitions: { worktree, name, origin, candidates } }),
  closeDefinitions: () => {
    if (get().definitions !== null) set({ definitions: null });
  },
  showReferences: (worktree, name, origin, result) =>
    set({
      definitions: null,
      f4Owner: "references",
      references: { worktree, name, origin, result, requestId: nextRequestId++ },
    }),
  updateReferences: (requestId, name, result) => {
    const cur = get().references;
    if (!cur || cur.requestId !== requestId) return;
    set({ references: { ...cur, name, result } });
  },
  closeReferences: () => {
    if (get().references !== null) set({ references: null, f4Owner: "search" });
  },
  setPanelWidth: (panelWidth) => {
    if (get().panelWidth !== panelWidth) set({ panelWidth });
  },
  toggleHideImports: () => set((s) => ({ hideImports: !s.hideImports })),
  claimF4: (f4Owner) => {
    if (get().f4Owner !== f4Owner) set({ f4Owner });
  },
}));

/** Clean display label for a raw clicked token before the backend refines it. */
function cleanToken(raw: string): string {
  return raw.trim().replace(/^['"`]+|['"`;,)]+$/g, "");
}

/**
 * Alt/Option+click on a token (or Cmd+click on a declaration, or "查引用" from
 * the definition popover): runs Tree-sitter-powered `find_references` and opens
 * the persistent right-side References Panel (dismissing any open Git detail modal
 * so the drawer is never hidden behind a backdrop).
 */
export function useFindReferences(worktree: string) {
  const navigate = useNavigate();
  const showReferences = useDefinitionStore((s) => s.showReferences);
  const updateReferences = useDefinitionStore((s) => s.updateReferences);
  const closeReferences = useDefinitionStore((s) => s.closeReferences);
  const active = useRef<AbortController | null>(null);

  return useCallback(
    async (loc: NavLocation) => {
      const label = cleanToken(loc.token);
      if (!label && loc.line <= 0) return;
      active.current?.abort();
      const ac = new AbortController();
      active.current = ac;

      // Ensure no GitDetailDialog modal backdrop covers the right-side drawer
      navigate({ ...CLOSE_DETAIL });
      showReferences(worktree, label || "…", loc, null);
      const reqId = useDefinitionStore.getState().references?.requestId ?? 0;

      try {
        const res = await api.findReferences(
          worktree,
          { path: loc.path, line: loc.line, col: loc.col, token: label || null, content: loc.content ?? null },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        if (!res.token && res.hits.length === 0) {
          closeReferences();
          return;
        }
        updateReferences(reqId, res.token || label, res);
      } catch {
        if (!ac.signal.aborted) {
          updateReferences(reqId, label, {
            token: label,
            scope: "workspace",
            defined_in: null,
            hits: [],
            total: 0,
            truncated: false,
            elapsed_ms: 0,
          });
        }
      }
    },
    [worktree, navigate, showReferences, updateReferences, closeReferences],
  );
}

/**
 * Cmd/Ctrl+click on a token: runs Tree-sitter-powered `goto_definition` in Rust
 * (local scope -> config-aware import & barrel chains -> receiver type hints ->
 * ranked language-scoped fallback). Jumps straight on a single hit; when clicking
 * directly on a declaration, switches automatically to Find References; on 0 or
 * multiple hits, opens the compact cursor-anchored Definition Picker.
 */
export function useGoToDefinition(worktree: string) {
  const open = useOpenFile();
  const showDefinitions = useDefinitionStore((s) => s.showDefinitions);
  const closeDefinitions = useDefinitionStore((s) => s.closeDefinitions);
  const findReferences = useFindReferences(worktree);
  const active = useRef<AbortController | null>(null);

  return useCallback(
    async (loc: NavLocation) => {
      const label = cleanToken(loc.token);
      if (!label && loc.line <= 0) return;
      active.current?.abort();
      const ac = new AbortController();
      active.current = ac;

      // Delay showing the loading popover briefly so sub-50ms local/import jumps never flash
      let shown = false;
      const timer = window.setTimeout(() => {
        if (!ac.signal.aborted) {
          shown = true;
          showDefinitions(worktree, label || "…", loc, null);
        }
      }, 90);

      try {
        const res = await api.gotoDefinition(
          worktree,
          { path: loc.path, line: loc.line, col: loc.col, token: label || null, content: loc.content ?? null },
          ac.signal,
        );
        window.clearTimeout(timer);
        if (ac.signal.aborted) return;

        // Clicked a comment or non-navigable keyword
        if (!res.token && res.hits.length === 0) {
          if (shown) closeDefinitions();
          return;
        }

        // VS Code behavior: Cmd+click directly on a declaration opens Find References
        if (res.on_declaration) {
          if (shown) closeDefinitions();
          void findReferences({ ...loc, token: res.token || label });
          return;
        }

        if (res.hits.length === 1) {
          if (shown) closeDefinitions();
          const hit = res.hits[0];
          open(hit.path, hit.line);
          return;
        }

        showDefinitions(worktree, res.token || label, loc, res.hits);
      } catch {
        window.clearTimeout(timer);
        if (!ac.signal.aborted) showDefinitions(worktree, label, loc, []);
      }
    },
    [worktree, open, showDefinitions, closeDefinitions, findReferences],
  );
}

/** Open whole-word case-sensitive search for `symbol` in the persistent Search view. */
export function useOpenGlobalReferences(worktree: string) {
  const navigate = useNavigate();
  const showSideBar = useSideBar((s) => s.show);
  const closeDefinitions = useDefinitionStore((s) => s.closeDefinitions);
  const closeReferences = useDefinitionStore((s) => s.closeReferences);
  return useCallback(
    (raw: string) => {
      const token = cleanToken(raw);
      if (!token) return;
      // Preserve previous query in Search history before overwriting
      const store = useSearchStore.getState();
      const prevQ = store.byWorktree[worktree]?.q?.trim();
      if (prevQ && prevQ !== token) store.pushHistory(prevQ);
      store.pushHistory(token);
      closeDefinitions();
      closeReferences();
      updateSearch(worktree, {
        q: token,
        regex: false,
        case_sensitive: true,
        whole_word: true,
        dir: null,
        path_filter: "",
        changed_only: false,
      });
      focusSearch();
      showSideBar();
      navigate({ ...CLOSE_DETAIL }, "/search");
    },
    [worktree, closeDefinitions, closeReferences, showSideBar, navigate],
  );
}

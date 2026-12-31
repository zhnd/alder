"use client";

import { useCallback, useRef } from "react";
import { create } from "zustand";
import { api, type DefinitionHit, type ReferencesResult } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { updateSearch } from "@/modules/search/search-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";

import { useOpenFile } from "./navigation";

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
};

export type DefinitionPickerMode = "definitions" | "references";

type DefinitionStore = {
  mode: DefinitionPickerMode;
  /** The symbol being looked up; null when the picker is closed. */
  name: string | null;
  /** Click origin, used to switch between definitions and references inside the picker. */
  origin: NavLocation | null;
  /** Candidate definitions; null while loading. */
  candidates: DefinitionHit[] | null;
  /** Reference results; null while loading. */
  references: ReferencesResult | null;
  showDefinitions: (name: string, origin: NavLocation, candidates: DefinitionHit[] | null) => void;
  showReferences: (name: string, origin: NavLocation, references: ReferencesResult | null) => void;
  close: () => void;
};

/** The symbol navigation picker's state (definitions & references). */
export const useDefinitionStore = create<DefinitionStore>()((set) => ({
  mode: "definitions",
  name: null,
  origin: null,
  candidates: null,
  references: null,
  showDefinitions: (name, origin, candidates) =>
    set({ mode: "definitions", name, origin, candidates, references: null }),
  showReferences: (name, origin, references) => set({ mode: "references", name, origin, references, candidates: null }),
  close: () => set({ name: null, origin: null, candidates: null, references: null }),
}));

/** Clean display label for a raw clicked token before the backend refines it. */
function cleanToken(raw: string): string {
  return raw.trim().replace(/^['"`]+|['"`;,)]+$/g, "");
}

/**
 * Alt/Option+click on a token (or Cmd+click on a declaration, or switching to
 * "引用" in the picker): runs Tree-sitter-powered `find_references` and opens
 * the in-place References Picker.
 */
export function useFindReferences(worktree: string) {
  const showReferences = useDefinitionStore((s) => s.showReferences);
  const close = useDefinitionStore((s) => s.close);
  const active = useRef<AbortController | null>(null);

  return useCallback(
    async (loc: NavLocation) => {
      const label = cleanToken(loc.token);
      if (!label && loc.line <= 0) return;
      active.current?.abort();
      const ac = new AbortController();
      active.current = ac;

      showReferences(label || "…", loc, null);
      try {
        const res = await api.findReferences(
          worktree,
          { path: loc.path, line: loc.line, col: loc.col, token: label || null, content: loc.content ?? null },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        if (!res.token && res.hits.length === 0) {
          close();
          return;
        }
        showReferences(res.token || label, loc, res);
      } catch {
        if (!ac.signal.aborted) {
          showReferences(label, loc, {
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
    [worktree, showReferences, close],
  );
}

/**
 * Cmd/Ctrl+click on a token: runs Tree-sitter-powered `goto_definition` in Rust
 * (local scope -> config-aware import & barrel chains -> receiver type hints ->
 * ranked language-scoped fallback). Jumps straight on a single hit; when clicking
 * directly on a declaration, switches automatically to Find References.
 */
export function useGoToDefinition(worktree: string) {
  const open = useOpenFile();
  const showDefinitions = useDefinitionStore((s) => s.showDefinitions);
  const close = useDefinitionStore((s) => s.close);
  const findReferences = useFindReferences(worktree);
  const active = useRef<AbortController | null>(null);

  return useCallback(
    async (loc: NavLocation) => {
      const label = cleanToken(loc.token);
      if (!label && loc.line <= 0) return;
      active.current?.abort();
      const ac = new AbortController();
      active.current = ac;

      // Delay showing the loading modal briefly so sub-50ms local/import jumps never flash a dialog
      let shown = false;
      const timer = window.setTimeout(() => {
        if (!ac.signal.aborted) {
          shown = true;
          showDefinitions(label || "…", loc, null);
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
          if (shown) close();
          return;
        }

        // VS Code behavior: Cmd+click directly on a declaration switches to Find References
        if (res.on_declaration) {
          void findReferences({ ...loc, token: res.token || label });
          return;
        }

        if (res.hits.length === 1) {
          if (shown) close();
          const hit = res.hits[0];
          open(hit.path, hit.line);
          return;
        }

        showDefinitions(res.token || label, loc, res.hits);
      } catch {
        window.clearTimeout(timer);
        if (!ac.signal.aborted) showDefinitions(label, loc, []);
      }
    },
    [worktree, open, showDefinitions, close, findReferences],
  );
}

/** Open whole-word case-sensitive search for `symbol` in the persistent Search view. */
export function useOpenGlobalReferences(worktree: string) {
  const navigate = useNavigate();
  const showSideBar = useSideBar((s) => s.show);
  const close = useDefinitionStore((s) => s.close);
  return useCallback(
    (raw: string) => {
      const token = cleanToken(raw);
      if (!token) return;
      close();
      updateSearch(worktree, {
        q: token,
        regex: false,
        case_sensitive: true,
        whole_word: true,
        dir: null,
        path_filter: "",
        changed_only: false,
      });
      showSideBar();
      navigate({}, "/search");
    },
    [worktree, close, showSideBar, navigate],
  );
}

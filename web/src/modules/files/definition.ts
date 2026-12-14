"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";
import { api, queries } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { updateSearch } from "@/modules/search/search-store";
import { useSideBar } from "@/modules/workbench/side-bar-store";

import { definitionPattern, isIdentifier, looksLikeSpecifier, resolveImport } from "./jump";
import { useOpenFile } from "./navigation";

export type DefinitionCandidate = { path: string; line: number; text: string };

type DefinitionStore = {
  /** The identifier being looked up; null when the picker is closed. */
  name: string | null;
  /** Its candidate definitions; null while searching. */
  candidates: DefinitionCandidate[] | null;
  show: (name: string, candidates: DefinitionCandidate[] | null) => void;
  close: () => void;
};

/** The definition picker's state (several or no candidates for a Cmd+click). */
export const useDefinitionStore = create<DefinitionStore>()((set) => ({
  name: null,
  candidates: null,
  show: (name, candidates) => set({ name, candidates }),
  close: () => set({ name: null, candidates: null }),
}));

/**
 * Cmd/Ctrl+click on a token: an import specifier opens the imported file; an
 * identifier jumps to its definition (searched with regexes for common
 * declaration forms), straight to a single hit, else through the picker.
 */
export function useGoToDefinition(worktree: string) {
  const qc = useQueryClient();
  const open = useOpenFile();
  const show = useDefinitionStore((s) => s.show);
  const close = useDefinitionStore((s) => s.close);
  return useCallback(
    async (raw: string, fromPath: string) => {
      const token = raw.trim().replace(/^['"`]+|['"`;,)]+$/g, "");
      const list = await qc.fetchQuery(queries.paths(worktree));

      if (looksLikeSpecifier(token)) {
        const target = resolveImport(token, fromPath, new Set(list.paths), list.paths);
        if (target) open(target);
        return;
      }
      if (!isIdentifier(token)) return;

      show(token, null);
      try {
        const res = await api.search(worktree, definitionPattern(token), {
          regex: true,
          case_sensitive: true,
          whole_word: false,
          dir: null,
        });
        const candidates = res.files.flatMap((f) =>
          f.matches.map((m) => ({ path: f.path, line: m.line, text: m.text })),
        );
        if (candidates.length === 1) {
          close();
          open(candidates[0].path, candidates[0].line);
        } else {
          show(token, candidates.slice(0, 100));
        }
      } catch {
        show(token, []);
      }
    },
    [worktree, qc, open, show, close],
  );
}

/**
 * Alt/Option+click on an identifier (or the "Find References" button in the
 * definition picker): opens the Search view with whole-word case-sensitive search.
 */
export function useFindReferences(worktree: string) {
  const navigate = useNavigate();
  const showSideBar = useSideBar((s) => s.show);
  const close = useDefinitionStore((s) => s.close);
  return useCallback(
    (raw: string) => {
      const token = raw.trim().replace(/^['"`]+|['"`;,)]+$/g, "");
      if (!isIdentifier(token)) return;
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

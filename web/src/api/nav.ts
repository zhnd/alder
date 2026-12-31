// Tree-sitter-powered code navigation (go to definition, find references, and file outline).

import type { DefinitionResult } from "@/generated/DefinitionResult";
import type { OutlineSymbol } from "@/generated/OutlineSymbol";
import type { ReferencesResult } from "@/generated/ReferencesResult";

import { call } from "./client";

export type NavQuery = {
  path: string;
  /** 1-based line number (0 if unavailable). */
  line: number;
  /** 0-based UTF-16 column offset within `line`. */
  col: number;
  /** Fallback clicked token text. */
  token?: string | null;
  /** Optional unsaved or historical file content; omit to read from disk. */
  content?: string | null;
};

export const navApi = {
  gotoDefinition: (worktree: string, q: NavQuery, signal?: AbortSignal) => {
    const id = crypto.randomUUID();
    const cancel = () => void call("search_cancel", { id });
    signal?.addEventListener("abort", cancel, { once: true });
    return call<DefinitionResult>("goto_definition", {
      id,
      worktree,
      path: q.path,
      line: q.line,
      col: q.col,
      token: q.token ?? null,
      content: q.content ?? null,
    }).finally(() => signal?.removeEventListener("abort", cancel));
  },
  findReferences: (worktree: string, q: NavQuery, signal?: AbortSignal) => {
    const id = crypto.randomUUID();
    const cancel = () => void call("search_cancel", { id });
    signal?.addEventListener("abort", cancel, { once: true });
    return call<ReferencesResult>("find_references", {
      id,
      worktree,
      path: q.path,
      line: q.line,
      col: q.col,
      token: q.token ?? null,
      content: q.content ?? null,
    }).finally(() => signal?.removeEventListener("abort", cancel));
  },
  fileSymbols: (worktree: string, path: string, content?: string | null) =>
    call<OutlineSymbol[]>("file_symbols", { worktree, path, content: content ?? null }),
};

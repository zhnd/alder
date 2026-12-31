import type { FuzzyFolderHit, FuzzyPathHit, FuzzyPathResult } from "@/api";

import type { FileSymbol, SymbolHit, SymbolKind } from "../../symbols";

/** `src/app.ts:42` or `app:42:7` -> query + line. */
export function splitLineSuffix(input: string): { query: string; line: number | null } {
  const m = input.match(/^(.*?):(\d+)(?::\d+)?$/);
  if (!m) return { query: input, line: null };
  return { query: m[1], line: Number(m[2]) };
}

export type QuickOpenMode = "file" | "symbol" | "line" | "command" | "commit";

export type QuickOpenItemAction =
  | { kind: "file"; path: string }
  | { kind: "folder"; path: string }
  | { kind: "more"; path: string }
  | { kind: "parent"; path: string };

export type FileResultsView = {
  folderBrowse: boolean;
  foldersFirst: boolean;
  primaryFolder: FuzzyFolderHit | null;
  otherFolders: readonly FuzzyFolderHit[];
  folders: readonly FuzzyFolderHit[];
  files: readonly FuzzyPathHit[];
  itemActions: Map<string, QuickOpenItemAction>;
  firstValue: string | null;
};

/** Parse Quick Open input into its active mode and mode-specific arguments. */
export function parseQuickOpenInput(
  raw: string,
  gotoMode: boolean,
  git: boolean,
): {
  mode: QuickOpenMode;
  query: string;
  line: number | null;
  symbolGroupByKind: boolean;
} {
  if (raw.startsWith(">")) {
    return { mode: "command", query: raw.slice(1), line: null, symbolGroupByKind: false };
  }
  if (raw.startsWith("@")) {
    const rest = raw.slice(1);
    const groupByKind = rest.startsWith(":");
    return {
      mode: "symbol",
      query: groupByKind ? rest.slice(1) : rest,
      line: null,
      symbolGroupByKind: groupByKind,
    };
  }
  if (git && raw.startsWith("#")) {
    return { mode: "commit", query: raw.slice(1).trim(), line: null, symbolGroupByKind: false };
  }

  const trimmed = raw.trim();
  const normalized = gotoMode && /^\d+$/.test(trimmed) ? `:${trimmed}` : trimmed;
  if (normalized.startsWith(":")) {
    const parsed = splitLineSuffix(normalized);
    return { mode: "line", query: "", line: parsed.line, symbolGroupByKind: false };
  }

  const { query, line } = splitLineSuffix(normalized);
  return { mode: "file", query, line, symbolGroupByKind: false };
}

/** Normalize a `cmdk` item value to lowercase because `cmdk` v1 lowercases values internally. */
export function cmdkVal(prefix: string, raw: string): string {
  return `${prefix}:${raw}`.toLowerCase();
}

/** Build the ordered, deduplicated file + folder view model for Quick Open. */
export function buildFileResultsView(result: FuzzyPathResult | undefined): FileResultsView {
  const itemActions = new Map<string, QuickOpenItemAction>();
  if (!result) {
    return {
      folderBrowse: false,
      foldersFirst: false,
      primaryFolder: null,
      otherFolders: [],
      folders: [],
      files: [],
      itemActions,
      firstValue: null,
    };
  }

  let firstValue: string | null = null;
  const register = (value: string, action: QuickOpenItemAction) => {
    if (firstValue === null) firstValue = value;
    itemActions.set(value, action);
  };

  if (result.folder_browse) {
    const primaryFolder = result.folders[0] ?? null;
    const shownDirs = new Set<string>();
    if (primaryFolder) {
      shownDirs.add(primaryFolder.path);
      for (const child of primaryFolder.children) {
        if (child.is_dir) shownDirs.add(child.path);
        const val = cmdkVal(child.is_dir ? "folder" : "file", child.path);
        register(val, { kind: child.is_dir ? "folder" : "file", path: child.path });
      }
    }
    const otherFolders = result.folders.slice(1).filter((f) => !shownDirs.has(f.path));
    for (const f of otherFolders) {
      const val = cmdkVal("folder", f.path);
      register(val, { kind: "folder", path: f.path });
    }
    return {
      folderBrowse: true,
      foldersFirst: true,
      primaryFolder,
      otherFolders,
      folders: result.folders,
      files: [],
      itemActions,
      firstValue,
    };
  }

  // Deduplicate files already shown inline under auto-expanded matched folders
  const inlineFilePaths = new Set<string>();
  for (const folder of result.folders) {
    for (const child of folder.children) {
      if (!child.is_dir) inlineFilePaths.add(child.path);
    }
  }
  const files = result.hits.filter((h) => !inlineFilePaths.has(h.path));
  const folders = result.folders;

  // Put folders first when a folder match outscores (or ties) the top remaining file hit
  const topFolderScore = folders[0]?.score ?? Number.NEGATIVE_INFINITY;
  const topFileScore = files[0]?.score ?? Number.NEGATIVE_INFINITY;
  const foldersFirst = folders.length > 0 && (files.length === 0 || topFolderScore >= topFileScore);

  const registerFolders = () => {
    for (const f of folders) {
      register(cmdkVal("folder", f.path), { kind: "folder", path: f.path });
      for (const child of f.children) {
        const val = cmdkVal(child.is_dir ? "child-dir" : "child-file", child.path);
        register(val, { kind: child.is_dir ? "folder" : "file", path: child.path });
      }
      if (f.direct_count > f.children.length && f.children.length > 0) {
        register(cmdkVal("more", f.path), { kind: "more", path: f.path });
      }
    }
  };

  const registerFiles = () => {
    for (const h of files) {
      register(cmdkVal("file", h.path), { kind: "file", path: h.path });
    }
  };

  if (foldersFirst) {
    registerFolders();
    registerFiles();
  } else {
    registerFiles();
    registerFolders();
  }

  return {
    folderBrowse: false,
    foldersFirst,
    primaryFolder: null,
    otherFolders: [],
    folders,
    files,
    itemActions,
    firstValue,
  };
}

/** Return the Quick Open input string for stepping up one directory from `dirPath`. */
export function parentFolderInput(dirPath: string): string {
  const clean = dirPath.replace(/\/+$/, "");
  if (!clean) return "";
  const slash = clean.lastIndexOf("/");
  return slash < 0 ? "/" : `${clean.slice(0, slash)}/`;
}

/** Group symbol hits by `SymbolKind` (for VS Code's `@:` category view). */
export function groupSymbolsByKind(hits: readonly SymbolHit[]): { kind: SymbolKind; items: SymbolHit[] }[] {
  const map = new Map<SymbolKind, SymbolHit[]>();
  for (const h of hits) {
    let list = map.get(h.symbol.kind);
    if (!list) {
      list = [];
      map.set(h.symbol.kind, list);
    }
    list.push(h);
  }
  return [...map.entries()].map(([kind, items]) => ({ kind, items }));
}

/** Count lines in text (returns null when text is unavailable). */
export function countTextLines(content: string | null | undefined): number | null {
  if (content === null || content === undefined) return null;
  if (content.length === 0) return 1;
  let count = 1;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) count++;
  }
  return count;
}

const HEX_SHA_RE = /^[0-9a-f]{4,40}$/i;

/**
 * Whether a `#` commit query should be sent as `{ sha }` vs `{ grep }`:
 * avoids misclassifying common English words made of hex letters (e.g. `dead`, `cafe`, `face`, `fade`)
 * as commit SHAs unless the query is 7+ chars or contains at least one digit.
 */
export function isLikelyCommitSha(query: string): boolean {
  return HEX_SHA_RE.test(query) && (query.length >= 7 || /\d/.test(query));
}

export type SymbolGroupItem = { symbol: FileSymbol; positions: number[] };

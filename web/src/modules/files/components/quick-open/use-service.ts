import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { api, type ChangeKind, keys, queries } from "@/api";
import { useOpenCommit } from "@/modules/git/navigation";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { draftKey, useDraftStore } from "../../draft-store";
import { type Tab, useEditorStore } from "../../editor-store";
import { useFileParams, useOpenFile, useRevealInExplorer } from "../../navigation";
import { useQuickOpenStore } from "../../quick-open-store";
import { filterSymbolsWithMatch } from "../../symbols";
import { type Command, filterCommandsWithMatch, useCommands } from "../../use-commands";
import {
  buildFileResultsView,
  cmdkVal,
  countTextLines,
  groupSymbolsByKind,
  isLikelyCommitSha,
  parentFolderInput,
  parseQuickOpenInput,
  type QuickOpenItemAction,
  type QuickOpenMode,
} from "./libs";

const EMPTY_RECENT: string[] = [];
const EMPTY_TABS: Tab[] = [];
const HEX_SHA_RE = /^[0-9a-f]{4,40}$/i;

export function useService() {
  const worktree = useOpenWorktree();
  const currentPath = useFileParams().path;
  const open = useQuickOpenStore((s) => s.open);
  const initialQuery = useQuickOpenStore((s) => s.prefill);
  const openSeq = useQuickOpenStore((s) => s.seq);
  const onOpenChange = useQuickOpenStore((s) => s.setOpen);
  const openFile = useOpenFile();
  const revealInExplorer = useRevealInExplorer();
  const openCommit = useOpenCommit();
  const git = useIsGit();

  const onOpen = (path: string, line: number | null) => {
    onOpenChange(false);
    openFile(path, line);
  };
  const onReveal = (targetPath: string) => {
    onOpenChange(false);
    revealInExplorer(targetPath);
  };

  const changes = useQuery({ ...queries.changes(worktree), enabled: open && git });
  const recent = useEditorStore((s) => s.byWorktree[worktree]?.recent ?? EMPTY_RECENT);
  const openTabs = useEditorStore((s) => s.byWorktree[worktree]?.tabs ?? EMPTY_TABS);

  const changeMap = useMemo(() => {
    const map = new Map<string, ChangeKind>();
    for (const c of changes.data ?? []) map.set(c.path, c.kind);
    return map;
  }, [changes.data]);

  const openTabSet = useMemo(() => new Set(openTabs.map((t) => t.path)), [openTabs]);

  const [input, setInput] = useState("");
  const deferred = useDeferredValue(input);
  const inputRef = useRef<HTMLInputElement>(null);
  const collapseCaretRef = useRef(false);

  const placeCaretAtEnd = (len: number) => {
    const run = () => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(len, len);
    };
    window.setTimeout(run, 0);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: openSeq triggers reset even when switching between modes while already open
  useEffect(() => {
    if (!open) return;
    const next = initialQuery ?? "";
    setInput(next);
    collapseCaretRef.current = next.length > 0;
    if (!next) return;
    const timer = window.setTimeout(() => {
      const el = inputRef.current;
      if (!el) return;
      el.setSelectionRange(next.length, next.length);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, initialQuery, openSeq]);

  const onInputFocus = () => {
    if (!collapseCaretRef.current) return;
    collapseCaretRef.current = false;
    const el = inputRef.current;
    if (!el) return;
    const end = el.value.length;
    window.setTimeout(() => el.setSelectionRange(end, end), 0);
  };

  // Opened via ⌃G: bare digits mean a line, even if the ":" got typed over.
  const gotoMode = initialQuery === ":";
  const parsedImmediate = parseQuickOpenInput(input, gotoMode, git);
  const parsedDeferred = parseQuickOpenInput(deferred, gotoMode, git);
  const mode = parsedImmediate.mode;

  // Live draft text (when the current file has unsaved edits) for `@` symbols and `:` line count
  const currentKey = currentPath ? draftKey(worktree, currentPath) : null;
  const draftText = useDraftStore((s) => (currentKey ? s.drafts[currentKey]?.text : undefined));
  const needsCurrentFile = open && mode === "line" && !!currentPath;
  const currentFile = useQuery({
    queryKey: keys.file(worktree, currentPath ?? ""),
    queryFn: () => api.file(worktree, currentPath!),
    enabled: needsCurrentFile,
  });

  const liveDraftText = useMemo(() => {
    if (!open || !currentPath) return null;
    const active = useDraftStore.getState().active;
    if (currentKey && active?.key === currentKey) {
      const live = active.getText();
      if (live || draftText === "") return live;
    }
    return draftText ?? null;
  }, [open, currentPath, currentKey, draftText]);

  const liveFileText = useMemo(() => {
    if (!needsCurrentFile || !currentPath) return null;
    if (liveDraftText !== null) return liveDraftText;
    return currentFile.data?.kind === "text" ? currentFile.data.content : null;
  }, [needsCurrentFile, currentPath, liveDraftText, currentFile.data]);

  const currentLineCount = useMemo(() => (mode === "line" ? countTextLines(liveFileText) : null), [mode, liveFileText]);

  // Tree-sitter-powered in-file symbol outline from Rust (`file_symbols`).
  // Include a fast content hash alongside length so same-length draft edits never hit stale symbols.
  const draftSymbolKey = useMemo(() => {
    if (liveDraftText === null) return null;
    let h = 0x811c9dc5;
    for (let i = 0; i < liveDraftText.length; i++) {
      h ^= liveDraftText.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return `draft:${liveDraftText.length}:${(h >>> 0).toString(36)}`;
  }, [liveDraftText]);

  const symbolsQ = useQuery({
    queryKey: keys.fileSymbols(worktree, currentPath ?? "", draftSymbolKey),
    queryFn: () => api.fileSymbols(worktree, currentPath!, liveDraftText),
    enabled: open && mode === "symbol" && !!currentPath,
    placeholderData: keepPreviousData,
    gcTime: 30_000,
  });

  const allSymbols = symbolsQ.data ?? [];

  const symbolHits = useMemo(
    () => (mode === "symbol" ? filterSymbolsWithMatch(allSymbols, parsedDeferred.query) : []),
    [mode, allSymbols, parsedDeferred.query],
  );
  const symbolGroups = useMemo(
    () =>
      mode === "symbol" && parsedImmediate.symbolGroupByKind ? groupSymbolsByKind(symbolHits.slice(0, 120)) : null,
    [mode, parsedImmediate.symbolGroupByKind, symbolHits],
  );

  // Command mode (`>`)
  const commands = useCommands();
  const commandHits = useMemo(
    () => (mode === "command" ? filterCommandsWithMatch(commands, parsedImmediate.query) : []),
    [mode, commands, parsedImmediate.query],
  );
  const runCommand = (c: Command) => {
    close(false);
    c.run();
  };

  // Commit mode (`#`): browse recent commits, filter by message, or open an explicit 4-40 hex SHA
  const commitQuery = mode === "commit" ? parsedDeferred.query : "";
  const commitId = mode === "commit" && HEX_SHA_RE.test(parsedImmediate.query) ? parsedImmediate.query : null;
  const commitLogFilter = useMemo(() => {
    if (!commitQuery) return {};
    return isLikelyCommitSha(commitQuery) ? { sha: commitQuery } : { grep: commitQuery };
  }, [commitQuery]);
  const commitsQ = useQuery({
    queryKey: ["quickOpenCommits", worktree, commitLogFilter] as const,
    queryFn: () => api.log(worktree, "current", 0, commitLogFilter),
    enabled: open && git && mode === "commit",
    placeholderData: keepPreviousData,
    gcTime: 10_000,
  });
  const commitItems = useMemo(() => (commitsQ.data?.commits ?? []).slice(0, 30), [commitsQ.data]);
  const onOpenCommit = (sha: string) => {
    close(false);
    openCommit(sha);
  };

  // File & folder fuzzy search (Rust `alder-core`)
  const fileQuery = mode === "file" ? parsedDeferred.query : "";
  const line = mode === "file" ? parsedDeferred.line : mode === "line" ? parsedImmediate.line : null;
  const fuzzy = useQuery({
    queryKey: keys.fuzzyPaths(worktree, fileQuery),
    queryFn: () => api.fuzzyPaths(worktree, fileQuery, 80),
    enabled: open && mode === "file",
    placeholderData: keepPreviousData,
    gcTime: 10_000,
  });
  const totalFiles = fuzzy.data?.total ?? null;
  const fileView = useMemo(
    () => (mode === "file" && fileQuery ? buildFileResultsView(fuzzy.data) : buildFileResultsView(undefined)),
    [mode, fileQuery, fuzzy.data],
  );

  // Empty file query: show recently opened files first, then uncommitted changed files
  const recentChanged = useMemo(() => {
    if (fileQuery || !changes.data) return [];
    const seen = new Set(recent);
    return changes.data.filter((c) => c.kind !== "deleted" && !seen.has(c.path)).slice(0, 10);
  }, [fileQuery, changes.data, recent]);

  // Unified map of item values -> actions so Tab, ArrowRight, ⌘Enter, and footer hints stay accurate
  const itemActions = useMemo(() => {
    if (mode !== "file") return new Map<string, QuickOpenItemAction>();
    if (fileQuery) return fileView.itemActions;
    const map = new Map<string, QuickOpenItemAction>();
    for (const p of recent) map.set(cmdkVal("recent", p), { kind: "file", path: p });
    for (const c of recentChanged) map.set(cmdkVal("changed", c.path), { kind: "file", path: c.path });
    return map;
  }, [mode, fileQuery, fileView.itemActions, recent, recentChanged]);

  const firstItemValue = useMemo(() => {
    if (mode === "file") {
      if (fileQuery) return fileView.firstValue;
      if (recent.length > 0) return cmdkVal("recent", recent[0]);
      if (recentChanged.length > 0) return cmdkVal("changed", recentChanged[0].path);
      return null;
    }
    if (mode === "command") return commandHits[0]?.command.id.toLowerCase() ?? null;
    if (mode === "symbol") {
      const s = symbolHits[0]?.symbol;
      return s ? cmdkVal("sym", `${s.kind}:${s.name}:${s.line}`) : null;
    }
    if (mode === "commit") {
      if (commitItems[0]) return cmdkVal("commit", commitItems[0].sha);
      return commitId ? "open-commit" : null;
    }
    if (mode === "line") return "goto-line";
    return null;
  }, [mode, fileQuery, fileView.firstValue, recent, recentChanged, commandHits, symbolHits, commitItems, commitId]);

  const [selectedValue, setSelectedValue] = useState("");
  const resetKey = `${mode}|${parsedDeferred.query}|${firstItemValue ?? ""}`;
  const [selectedFor, setSelectedFor] = useState(resetKey);
  if (selectedFor !== resetKey) {
    setSelectedFor(resetKey);
    setSelectedValue(firstItemValue ?? "");
  }
  const activeValue = selectedValue || firstItemValue || "";
  const activeAction = itemActions.get(activeValue) ?? null;

  const enterFolder = (dirPath: string) => {
    const next = dirPath ? `${dirPath.replace(/\/+$/, "")}/` : "/";
    setInput(next);
    placeCaretAtEnd(next.length);
  };

  const stepUpFolder = (dirPath: string) => {
    const next = parentFolderInput(dirPath);
    setInput(next);
    placeCaretAtEnd(next.length);
  };

  const switchMode = (target: QuickOpenMode) => {
    const prefix =
      target === "command" ? ">" : target === "symbol" ? "@" : target === "line" ? ":" : target === "commit" ? "#" : "";
    setInput(prefix);
    placeCaretAtEnd(prefix.length);
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setInput("");
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    // ⌘Enter / Ctrl+Enter: reveal the highlighted file or folder directly in the Explorer tree
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && mode === "file") {
      const target = activeAction?.path ?? (fileView.folderBrowse ? fileView.primaryFolder?.path : undefined);
      if (target) {
        e.preventDefault();
        onReveal(target);
      }
      return;
    }

    // Tab or ArrowRight (when caret at end): drill into the highlighted folder (VS Code / WebStorm style);
    // always prevent Tab from escaping the Quick Open input.
    if (e.key === "Tab") {
      e.preventDefault();
      if (mode === "file" && activeAction && (activeAction.kind === "folder" || activeAction.kind === "more")) {
        enterFolder(activeAction.path);
      }
      return;
    }
    if (
      mode === "file" &&
      e.key === "ArrowRight" &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      inputRef.current?.selectionStart === input.length &&
      inputRef.current?.selectionEnd === input.length
    ) {
      if (activeAction && (activeAction.kind === "folder" || activeAction.kind === "more")) {
        e.preventDefault();
        enterFolder(activeAction.path);
        return;
      }
    }

    // ":42" must not depend on cmdk having highlighted the item yet
    if (e.key === "Enter" && mode === "line" && line !== null && currentPath) {
      e.preventDefault();
      const clamped = currentLineCount ? Math.max(1, Math.min(currentLineCount, line)) : Math.max(1, line);
      onOpen(currentPath, clamped);
    }
  };

  const isMac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";

  return {
    inputRef,
    mode,
    git,
    isMac,
    switchMode,
    selectedValue: activeValue,
    setSelectedValue,
    activeAction,
    commandHits,
    runCommand,
    symbolHits,
    symbolGroups,
    symbolGroupByKind: parsedImmediate.symbolGroupByKind,
    symbolLoading: mode === "symbol" && symbolsQ.isLoading,
    commitId,
    commitItems,
    commitsLoading: mode === "commit" && commitsQ.isLoading,
    onOpenCommit,
    currentPath,
    currentLineCount,
    open,
    onOpen,
    onReveal,
    enterFolder,
    stepUpFolder,
    totalFiles,
    recent,
    recentChanged,
    changeMap,
    openTabSet,
    input,
    setInput,
    fileQuery,
    line,
    fileView,
    close,
    onInputKeyDown,
    onInputFocus,
  };
}

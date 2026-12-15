import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { api, keys, queries } from "@/api";
import { useOpenCommit } from "@/modules/git/navigation";
import { useIsGit, useOpenWorktree } from "@/modules/workbench/worktree";

import { draftKey, useDraftStore } from "../../draft-store";
import { useEditorStore } from "../../editor-store";
import { splitLineSuffix } from "../../fuzzy";
import { useFileParams, useOpenFile } from "../../navigation";
import { useQuickOpenStore } from "../../quick-open-store";
import { extractSymbols, filterSymbols } from "../../symbols";
import { type Command, filterCommands, useCommands } from "../../use-commands";

const EMPTY_RECENT: string[] = [];

export function useService() {
  const worktree = useOpenWorktree();
  const currentPath = useFileParams().path;
  const open = useQuickOpenStore((s) => s.open);
  const initialQuery = useQuickOpenStore((s) => s.prefill);
  const openSeq = useQuickOpenStore((s) => s.seq);
  const onOpenChange = useQuickOpenStore((s) => s.setOpen);
  const openFile = useOpenFile();
  const onOpen = (path: string, line: number | null) => {
    onOpenChange(false);
    openFile(path, line);
  };
  // Fuzzy matching runs in Rust (`alder-core`) against its cached path list,
  // so Quick Open never pulls hundreds of thousands of paths into WebKit.
  const changes = useQuery({ ...queries.changes(worktree), enabled: open });
  const recent = useEditorStore((s) => s.byWorktree[worktree]?.recent ?? EMPTY_RECENT);
  const [input, setInput] = useState("");
  const deferred = useDeferredValue(input);
  const inputRef = useRef<HTMLInputElement>(null);
  const collapseCaretRef = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: openSeq triggers reset even when switching between modes while already open
  useEffect(() => {
    if (!open) return;
    const next = initialQuery ?? "";
    setInput(next);
    collapseCaretRef.current = next.length > 0;
    if (!next) return;
    // the box opens with its text selected: put the caret after the prefill, so typing goes after ">", "@" or ":"
    const placeCaret = () => {
      const el = inputRef.current;
      if (!el) return;
      el.setSelectionRange(next.length, next.length);
    };
    const frame = requestAnimationFrame(placeCaret);
    const timer = window.setTimeout(placeCaret, 0);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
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
  const parse = (raw: string) => splitLineSuffix(gotoMode && /^\d+$/.test(raw.trim()) ? `:${raw.trim()}` : raw.trim());
  // ">" runs a command, "@" lists symbols in the current file (⌘⇧O), "#" opens a commit by its id
  const git = useIsGit();
  const mode = input.startsWith(">")
    ? "command"
    : input.startsWith("@")
      ? "symbol"
      : git && input.startsWith("#")
        ? "commit"
        : "file";
  const currentKey = currentPath ? draftKey(worktree, currentPath) : null;
  const draftText = useDraftStore((s) => (currentKey ? s.drafts[currentKey]?.text : undefined));
  const currentFile = useQuery({
    queryKey: keys.file(worktree, currentPath ?? ""),
    queryFn: () => api.file(worktree, currentPath!),
    enabled: open && mode === "symbol" && !!currentPath,
  });
  // Prefer live editor text / unsaved draft over disk content so newly written symbols show up immediately
  const liveSymbolText = useMemo(() => {
    if (!open || mode !== "symbol" || !currentPath) return null;
    const active = useDraftStore.getState().active;
    if (currentKey && active?.key === currentKey) {
      const live = active.getText();
      if (live || draftText === "") return live;
    }
    if (draftText !== undefined) return draftText;
    return currentFile.data?.kind === "text" ? currentFile.data.content : null;
  }, [open, mode, currentPath, currentKey, draftText, currentFile.data]);
  const allSymbols = useMemo(() => {
    if (!currentPath || liveSymbolText === null) return [];
    return extractSymbols(liveSymbolText, currentPath);
  }, [currentPath, liveSymbolText]);
  const symbolHits = useMemo(
    () => (mode === "symbol" ? filterSymbols(allSymbols, deferred.slice(1)) : []),
    [mode, allSymbols, deferred],
  );
  const commands = useCommands();
  const commandHits = mode === "command" ? filterCommands(commands, input.slice(1)) : [];
  const commitId = mode === "commit" && /^[0-9a-f]{4,40}$/i.test(input.slice(1).trim()) ? input.slice(1).trim() : null;
  const openCommit = useOpenCommit();
  const runCommand = (c: Command) => {
    close(false);
    c.run();
  };
  const onOpenCommit = (sha: string) => {
    close(false);
    openCommit(sha);
  };
  const { query, line } = mode === "file" ? parse(deferred) : { query: "", line: null };
  const gotoLineOnly = query === "" && line !== null && currentPath !== null;
  const fuzzy = useQuery({
    queryKey: keys.fuzzyPaths(worktree, query),
    queryFn: () => api.fuzzyPaths(worktree, query, 60),
    enabled: open && mode === "file",
    placeholderData: keepPreviousData,
    gcTime: 10_000,
  });
  const hits = query ? (fuzzy.data?.hits ?? []) : [];
  const totalFiles = fuzzy.data?.total ?? null;

  // When the input is empty, show recently opened files first, then changed files.
  const recentChanged = useMemo(() => {
    if (query || !changes.data) return [];
    const seen = new Set(recent);
    return changes.data.filter((c) => c.kind !== "deleted" && !seen.has(c.path)).slice(0, 8);
  }, [query, changes.data, recent]);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setInput("");
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // ":42" must not depend on cmdk having highlighted the item yet
    if (e.key !== "Enter") return;
    const now = parse(input);
    if (now.query === "" && now.line !== null && currentPath) {
      e.preventDefault();
      onOpen(currentPath, now.line);
    }
  };

  return {
    inputRef,
    mode,
    commandHits,
    runCommand,
    symbolHits,
    symbolLoading: mode === "symbol" && currentFile.isLoading,
    commitId,
    onOpenCommit,
    currentPath,
    open,
    onOpen,
    totalFiles,
    recent,
    recentChanged,
    input,
    setInput,
    query,
    line,
    gotoLineOnly,
    hits,
    close,
    onInputKeyDown,
    onInputFocus,
  };
}

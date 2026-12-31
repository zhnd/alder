"use client";

import {
  ArrowUpLeft,
  ChevronRight,
  Clock,
  CornerDownLeft,
  FileCode2,
  FileDiff,
  Folder,
  FolderOpen,
  FolderTree,
  GitCommitHorizontal,
} from "lucide-react";

import type { ChangeKind, FuzzyFolderHit, FuzzyPathHit } from "@/api";
import { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import { SYMBOL_BADGE } from "../../symbols";
import { HighlightedPath, HighlightedText } from "../highlighted-path";
import { cmdkVal, type QuickOpenMode } from "./libs";
import { useService } from "./use-service";

const GIT_BADGE: Record<ChangeKind, [string, string]> = {
  added: ["A", "text-git-add"],
  untracked: ["U", "text-git-add"],
  modified: ["M", "text-git-mod"],
  type_changed: ["T", "text-git-mod"],
  renamed: ["R", "text-git-mod"],
  copied: ["C", "text-git-mod"],
  deleted: ["D", "text-git-del"],
  conflicted: ["!", "text-git-del"],
};

const MODE_TABS: readonly { id: QuickOpenMode; label: string; prefix?: string; gitOnly?: boolean }[] = [
  { id: "file", label: "文件与目录" },
  { id: "symbol", label: "符号", prefix: "@" },
  { id: "line", label: "行号", prefix: ":" },
  { id: "command", label: "命令", prefix: ">" },
  { id: "commit", label: "提交", prefix: "#", gitOnly: true },
];

function FileTrailingMeta({
  path,
  line,
  changeMap,
  openTabSet,
}: {
  path: string;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
}) {
  const kind = changeMap.get(path);
  const badge = kind ? GIT_BADGE[kind] : null;
  const isOpen = openTabSet.has(path);
  if (!badge && !isOpen && line === null) return null;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {line !== null && (
        <span className="rounded bg-signal-soft px-1 font-mono text-[10.5px] text-signal tabular-nums">:{line}</span>
      )}
      {isOpen && (
        <span className="rounded bg-chrome-active px-1.5 py-0.5 text-[10.5px] text-muted-foreground">已打开</span>
      )}
      {badge && <span className={cn("w-3 text-center font-mono text-[11px] font-semibold", badge[1])}>{badge[0]}</span>}
    </span>
  );
}

function FolderBlock({
  folder,
  line,
  changeMap,
  openTabSet,
  onEnterFolder,
  onOpenFile,
  onReveal,
}: {
  folder: FuzzyFolderHit;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
  onEnterFolder: (dirPath: string) => void;
  onOpenFile: (path: string, line: number | null) => void;
  onReveal: (targetPath: string) => void;
}) {
  const expanded = folder.children.length > 0;
  const folderName = folder.path.split("/").pop() || folder.path;

  return (
    <div className="space-y-0.5">
      <CommandItem
        value={cmdkVal("folder", folder.path)}
        onSelect={() => onEnterFolder(folder.path)}
        className="group/folder gap-2.5"
      >
        {expanded ? (
          <FolderOpen className="size-3.5 shrink-0 text-signal" />
        ) : (
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <HighlightedPath path={folder.path} positions={folder.positions} isDir />
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {folder.file_count === 0 ? "空目录" : `${folder.file_count.toLocaleString()} 个文件`}
          </span>
          <button
            type="button"
            tabIndex={-1}
            title="在文件树中定位"
            aria-label={`在文件树中定位 ${folder.path}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onReveal(folder.path);
            }}
            className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/folder:opacity-100 group-data-selected/command-item:opacity-100 hover:bg-chrome-active hover:text-foreground"
          >
            <FolderTree className="size-3" />
          </button>
        </span>
      </CommandItem>

      {expanded && (
        <div className="ml-3.5 space-y-0.5 border-l border-border/70 pl-2">
          {folder.children.map((child) =>
            child.is_dir ? (
              <CommandItem
                key={`child-dir:${child.path}`}
                value={cmdkVal("child-dir", child.path)}
                onSelect={() => onEnterFolder(child.path)}
                className="gap-2 py-1 text-[13px]"
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={child.path} positions={[]} isDir hideParent />
                <span className="ml-auto text-[11px] text-muted-foreground/75">子目录</span>
              </CommandItem>
            ) : (
              <CommandItem
                key={`child-file:${child.path}`}
                value={cmdkVal("child-file", child.path)}
                onSelect={() => onOpenFile(child.path, line)}
                className="gap-2 py-1 text-[13px]"
              >
                <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={child.path} positions={[]} hideParent />
                <FileTrailingMeta path={child.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
              </CommandItem>
            ),
          )}
          {folder.direct_count > folder.children.length && (
            <CommandItem
              value={cmdkVal("more", folder.path)}
              onSelect={() => onEnterFolder(folder.path)}
              className="gap-2 py-1 text-[12px] text-muted-foreground"
            >
              <ChevronRight className="size-3 shrink-0" />
              <span>
                查看 <span className="font-mono text-foreground/85">{folderName}/</span> 下全部{" "}
                {folder.direct_count.toLocaleString()} 项…
              </span>
              <span className="ml-auto text-[11px] text-muted-foreground/75">Tab</span>
            </CommandItem>
          )}
        </div>
      )}
    </div>
  );
}

function FileHitRow({
  hit,
  line,
  changeMap,
  openTabSet,
  onOpen,
}: {
  hit: FuzzyPathHit;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
  onOpen: (path: string, line: number | null) => void;
}) {
  return (
    <CommandItem value={cmdkVal("file", hit.path)} onSelect={() => onOpen(hit.path, line)} className="gap-2.5">
      <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
      <HighlightedPath path={hit.path} positions={hit.positions} />
      <FileTrailingMeta path={hit.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
    </CommandItem>
  );
}

/**
 * Quick Open (`⌘P`), modeled on VS Code & WebStorm:
 * - Fuzzy file & folder matching with matched folders automatically displaying their files underneath.
 * - Trailing `/` (or `Tab` / `Enter` on a folder) browses inside that directory; `/` browses root.
 * - `dir/file` slash matching, space-separated multi-token filtering, `/prefix` root anchoring.
 * - `path:42` opens at a line, `:42` jumps in current file, `@` (`@:` grouped) lists symbols,
 *   `>` runs commands, `#` searches & opens commits.
 */
export function QuickOpen() {
  const {
    inputRef,
    mode,
    git,
    isMac,
    switchMode,
    selectedValue,
    setSelectedValue,
    activeAction,
    commandHits,
    runCommand,
    symbolHits,
    symbolGroups,
    symbolGroupByKind,
    symbolLoading,
    commitId,
    commitItems,
    commitsLoading,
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
  } = useService();

  const modKey = isMac ? "⌘" : "Ctrl+";
  const folderCount = fileView.folders.length;
  const fileCount = fileView.files.length;
  const hasQueryMatches = fileView.folderBrowse ? fileView.primaryFolder !== null : folderCount > 0 || fileCount > 0;

  const placeholder =
    mode === "command"
      ? "输入命令名称或关键字…"
      : mode === "symbol"
        ? "查找当前文件符号（输入 @: 按类型分组）…"
        : mode === "line"
          ? currentLineCount
            ? `输入行号（1 – ${currentLineCount.toLocaleString()}）…`
            : "输入要跳转的行号…"
          : mode === "commit"
            ? "输入提交说明关键字或提交号（SHA）…"
            : "文件名或文件夹（输入 / 浏览目录，如 find-bar/）";

  const renderFolderGroup = () =>
    folderCount > 0 && (
      <CommandGroup heading={`匹配的文件夹（${folderCount}）`}>
        {fileView.folders.map((folder) => (
          <FolderBlock
            key={folder.path}
            folder={folder}
            line={line}
            changeMap={changeMap}
            openTabSet={openTabSet}
            onEnterFolder={enterFolder}
            onOpenFile={onOpen}
            onReveal={onReveal}
          />
        ))}
      </CommandGroup>
    );

  const renderFileGroup = () =>
    fileCount > 0 && (
      <CommandGroup
        heading={
          folderCount > 0
            ? `其他匹配文件（${fileCount >= 80 ? "前 80" : fileCount}）`
            : `${fileCount >= 80 ? "前 80 个" : `${fileCount} 个`}匹配文件`
        }
      >
        {fileView.files.map((hit) => (
          <FileHitRow
            key={hit.path}
            hit={hit}
            line={line}
            changeMap={changeMap}
            openTabSet={openTabSet}
            onOpen={onOpen}
          />
        ))}
      </CommandGroup>
    );

  const footerHint =
    mode === "file"
      ? activeAction?.kind === "folder" || activeAction?.kind === "more"
        ? `↵ / Tab 进入目录 · ${modKey}↵ 在文件树中定位`
        : activeAction?.kind === "file"
          ? `↵ 打开文件 · ${modKey}↵ 在文件树中定位`
          : "输入文件夹名自动展示内部文件 · 输入 / 浏览目录"
      : mode === "symbol"
        ? symbolGroupByKind
          ? "↵ 跳转符号 · 按类型分组中"
          : "↵ 跳转符号 · 输入 @: 按类型分组"
        : mode === "commit"
          ? "↵ 打开提交详情"
          : mode === "command"
            ? "↵ 执行命令"
            : "↵ 跳到指定行";

  return (
    <CommandDialog
      open={open}
      onOpenChange={close}
      title="快速打开"
      description="按文件名、文件夹、符号、行号、命令或提交快速跳转"
      // anchored near the top so the input box never jumps as result counts change
      className="top-[12vh] translate-y-0 sm:max-w-2xl"
    >
      <Command shouldFilter={false} loop value={selectedValue} onValueChange={setSelectedValue}>
        <CommandInput
          ref={inputRef}
          value={input}
          onValueChange={setInput}
          onKeyDown={onInputKeyDown}
          onFocus={onInputFocus}
          placeholder={placeholder}
        />

        {/* Mode bar (WebStorm Search Everywhere tabs + VS Code prefix syntax) */}
        <div className="flex items-center gap-1 border-b border-border/60 px-2 py-1.5">
          {MODE_TABS.filter((t) => !t.gitOnly || git).map((t) => {
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                type="button"
                tabIndex={-1}
                onClick={() => switchMode(t.id)}
                className={cn(
                  "flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] transition-colors",
                  active
                    ? "bg-chrome-active font-medium text-foreground"
                    : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
                )}
              >
                <span>{t.label}</span>
                {t.prefix && <span className="font-mono text-[10.5px] opacity-65">{t.prefix}</span>}
              </button>
            );
          })}
          {mode === "file" && fileView.folderBrowse && fileView.primaryFolder && (
            <div className="ml-auto flex items-center gap-1">
              {fileView.primaryFolder.path && (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => stepUpFolder(fileView.primaryFolder!.path)}
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
                    title="返回上一级目录"
                  >
                    <ArrowUpLeft className="size-3" />
                    <span>上级</span>
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => onReveal(fileView.primaryFolder!.path)}
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
                    title="在左侧文件树中定位此目录"
                  >
                    <FolderTree className="size-3" />
                    <span>定位</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <CommandList className="max-h-[min(60vh,30rem)]">
          {mode === "command" ? (
            commandHits.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的命令</div>
            ) : (
              <CommandGroup heading="命令">
                {commandHits.map(({ command: c, positions }) => (
                  <CommandItem key={c.id} value={c.id.toLowerCase()} onSelect={() => runCommand(c)} className="gap-2.5">
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    <HighlightedText text={c.label} positions={positions} className="truncate" />
                    {c.keys && (
                      <Kbd data-slot="command-shortcut" className="ml-auto shrink-0">
                        {c.keys}
                      </Kbd>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )
          ) : mode === "symbol" ? (
            !currentPath ? (
              <div className="py-6 text-center text-sm text-muted-foreground">请先打开一个文件再查找符号</div>
            ) : symbolLoading ? (
              <div className="py-6 text-center text-sm text-muted-foreground">正在解析文件符号…</div>
            ) : symbolHits.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的符号</div>
            ) : symbolGroups ? (
              symbolGroups.map(({ kind, items }) => {
                const badge = SYMBOL_BADGE[kind];
                return (
                  <CommandGroup key={kind} heading={`${badge.label}（${items.length}）`}>
                    {items.map(({ symbol: s, positions }) => (
                      <CommandItem
                        key={`${s.kind}:${s.name}:${s.line}`}
                        value={cmdkVal("sym", `${s.kind}:${s.name}:${s.line}`)}
                        onSelect={() => onOpen(currentPath, s.line)}
                        className="gap-2.5"
                      >
                        <span
                          title={badge.label}
                          className="flex h-4 min-w-6 shrink-0 items-center justify-center rounded bg-chrome-active px-1 font-mono text-[10.5px] font-medium text-muted-foreground"
                        >
                          {badge.short}
                        </span>
                        <HighlightedText
                          text={s.name}
                          positions={positions}
                          className="min-w-0 truncate font-mono text-[13px]"
                        />
                        {s.container && (
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{s.container}</span>
                        )}
                        <span
                          data-slot="command-shortcut"
                          className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums"
                        >
                          :{s.line}
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                );
              })
            ) : (
              <CommandGroup
                heading={`${currentPath.split("/").pop()} 中的符号（${symbolHits.length > 120 ? `前 120 / ${symbolHits.length}` : symbolHits.length}）`}
              >
                {symbolHits.slice(0, 120).map(({ symbol: s, positions }) => {
                  const badge = SYMBOL_BADGE[s.kind];
                  return (
                    <CommandItem
                      key={`${s.kind}:${s.name}:${s.line}`}
                      value={cmdkVal("sym", `${s.kind}:${s.name}:${s.line}`)}
                      onSelect={() => onOpen(currentPath, s.line)}
                      className="gap-2.5"
                    >
                      <span
                        title={badge.label}
                        className="flex h-4 min-w-6 shrink-0 items-center justify-center rounded bg-chrome-active px-1 font-mono text-[10.5px] font-medium text-muted-foreground"
                      >
                        {badge.short}
                      </span>
                      <HighlightedText
                        text={s.name}
                        positions={positions}
                        className="min-w-0 truncate font-mono text-[13px]"
                      />
                      {s.container && (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{s.container}</span>
                      )}
                      <span
                        data-slot="command-shortcut"
                        className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums"
                      >
                        :{s.line}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )
          ) : mode === "commit" ? (
            commitsLoading && commitItems.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">正在查找提交…</div>
            ) : commitItems.length > 0 || commitId ? (
              <>
                {commitId && !commitItems.some((c) => c.sha.startsWith(commitId.toLowerCase())) && (
                  <CommandGroup heading="直接打开提交">
                    <CommandItem value="open-commit" onSelect={() => onOpenCommit(commitId)} className="gap-2.5">
                      <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                      <span>
                        打开提交 <span className="font-mono text-signal">{commitId}</span>
                      </span>
                    </CommandItem>
                  </CommandGroup>
                )}
                {commitItems.length > 0 && (
                  <CommandGroup heading={`提交（${commitItems.length}）`}>
                    {commitItems.map((c) => (
                      <CommandItem
                        key={c.sha}
                        value={cmdkVal("commit", c.sha)}
                        onSelect={() => onOpenCommit(c.sha)}
                        className="gap-2.5"
                      >
                        <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="shrink-0 font-mono text-[12px] text-signal">{c.sha.slice(0, 7)}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px]">{c.subject}</span>
                        <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground">{c.author}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </>
            ) : (
              <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的提交</div>
            )
          ) : mode === "line" ? (
            !currentPath ? (
              <div className="py-6 text-center text-sm text-muted-foreground">请先打开一个文件再跳到指定行</div>
            ) : line !== null ? (
              <CommandGroup>
                <CommandItem
                  value="goto-line"
                  onSelect={() =>
                    onOpen(
                      currentPath,
                      currentLineCount ? Math.max(1, Math.min(currentLineCount, line)) : Math.max(1, line),
                    )
                  }
                  className="gap-2.5"
                >
                  <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>
                    跳到第 <span className="font-mono font-semibold text-signal">{line}</span> 行
                    {currentLineCount !== null && line > currentLineCount && (
                      <span className="ml-1.5 text-[12px] text-caution">
                        （超出总行数 {currentLineCount}，将跳至末行）
                      </span>
                    )}
                  </span>
                  <span
                    data-slot="command-shortcut"
                    className="ml-auto truncate font-mono text-xs text-muted-foreground"
                  >
                    {currentPath.split("/").pop()}
                  </span>
                </CommandItem>
              </CommandGroup>
            ) : (
              <div className="py-6 text-center text-sm text-muted-foreground">
                输入行号
                {currentLineCount !== null && (
                  <span className="ml-1 font-mono text-foreground/80">
                    （共 {currentLineCount.toLocaleString()} 行）
                  </span>
                )}
              </div>
            )
          ) : totalFiles === null ? (
            <div className="py-6 text-center text-sm text-muted-foreground">正在读取文件列表…</div>
          ) : !fileQuery ? (
            recent.length > 0 || recentChanged.length > 0 ? (
              <>
                {recent.length > 0 && (
                  <CommandGroup heading="最近打开">
                    {recent.map((p) => (
                      <CommandItem
                        key={p}
                        value={cmdkVal("recent", p)}
                        onSelect={() => onOpen(p, line)}
                        className="gap-2.5"
                      >
                        <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                        <HighlightedPath path={p} positions={[]} />
                        <FileTrailingMeta path={p} line={line} changeMap={changeMap} openTabSet={openTabSet} />
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {recentChanged.length > 0 && (
                  <CommandGroup heading="当前改动">
                    {recentChanged.map((c) => (
                      <CommandItem
                        key={c.path}
                        value={cmdkVal("changed", c.path)}
                        onSelect={() => onOpen(c.path, line)}
                        className="gap-2.5"
                      >
                        <FileDiff className="size-3.5 shrink-0 text-git-mod" />
                        <HighlightedPath path={c.path} positions={[]} />
                        <FileTrailingMeta path={c.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </>
            ) : (
              <div className="space-y-1 px-4 py-6 text-center text-sm text-muted-foreground">
                <p>
                  输入文件名或文件夹名，例如 <span className="font-mono text-foreground">find-bar</span> 或{" "}
                  <span className="font-mono text-foreground">files/index</span>
                </p>
                <p className="text-[12px]">
                  输入 <span className="font-mono text-foreground">/</span> 可直接从根目录浏览文件夹
                </p>
              </div>
            )
          ) : fileView.folderBrowse ? (
            fileView.primaryFolder ? (
              <>
                <CommandGroup
                  heading={
                    fileView.primaryFolder.path
                      ? `${fileView.primaryFolder.path}/（${fileView.primaryFolder.direct_count.toLocaleString()} 项）`
                      : `根目录（${fileView.primaryFolder.direct_count.toLocaleString()} 项）`
                  }
                >
                  {fileView.primaryFolder.children.length === 0 ? (
                    <div className="py-5 text-center text-[13px] text-muted-foreground">此文件夹为空</div>
                  ) : (
                    fileView.primaryFolder.children.map((child) =>
                      child.is_dir ? (
                        <CommandItem
                          key={`folder:${child.path}`}
                          value={cmdkVal("folder", child.path)}
                          onSelect={() => enterFolder(child.path)}
                          className="gap-2.5"
                        >
                          <Folder className="size-3.5 shrink-0 text-signal" />
                          <HighlightedPath path={child.path} positions={[]} isDir hideParent />
                          <span className="ml-auto text-[11px] text-muted-foreground/75">Tab 进入</span>
                        </CommandItem>
                      ) : (
                        <CommandItem
                          key={`file:${child.path}`}
                          value={cmdkVal("file", child.path)}
                          onSelect={() => onOpen(child.path, line)}
                          className="gap-2.5"
                        >
                          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                          <HighlightedPath path={child.path} positions={[]} hideParent />
                          <FileTrailingMeta
                            path={child.path}
                            line={line}
                            changeMap={changeMap}
                            openTabSet={openTabSet}
                          />
                        </CommandItem>
                      ),
                    )
                  )}
                </CommandGroup>
                {fileView.otherFolders.length > 0 && (
                  <CommandGroup heading={`其他匹配目录（${fileView.otherFolders.length}）`}>
                    {fileView.otherFolders.map((f) => (
                      <CommandItem
                        key={`folder:${f.path}`}
                        value={cmdkVal("folder", f.path)}
                        onSelect={() => enterFolder(f.path)}
                        className="gap-2.5"
                      >
                        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                        <HighlightedPath path={f.path} positions={f.positions} isDir />
                        <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                          {f.file_count.toLocaleString()} 个文件
                        </span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </>
            ) : (
              <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的文件夹</div>
            )
          ) : !hasQueryMatches ? (
            <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的文件或文件夹</div>
          ) : fileView.foldersFirst ? (
            <>
              {renderFolderGroup()}
              {renderFileGroup()}
            </>
          ) : (
            <>
              {renderFileGroup()}
              {renderFolderGroup()}
            </>
          )}
        </CommandList>

        <div className="flex items-center justify-between gap-2 border-t border-border/70 px-3 py-1.5 text-[11.5px] text-muted-foreground">
          <span className="truncate">{footerHint}</span>
          <span className="shrink-0 tabular-nums">
            {mode === "symbol"
              ? `${symbolHits.length.toLocaleString()} 个符号`
              : mode === "command"
                ? `${commandHits.length} 个命令`
                : mode === "commit"
                  ? `${commitItems.length} 条提交`
                  : totalFiles !== null
                    ? `${totalFiles.toLocaleString()} 个文件`
                    : ""}
          </span>
        </div>
      </Command>
    </CommandDialog>
  );
}

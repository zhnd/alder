"use client";

import { ArrowUpLeft, ChevronRight, CornerDownLeft, FolderTree } from "lucide-react";

import { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import { HighlightedText } from "../highlighted-path";
import { QuickOpenCommitList } from "./commit-list";
import { QuickOpenFileList } from "./file-list";
import type { QuickOpenMode } from "./libs";
import { QuickOpenSymbolList } from "./symbol-list";
import { useService } from "./use-service";

const MODE_TABS: readonly { id: QuickOpenMode; label: string; prefix?: string; gitOnly?: boolean }[] = [
  { id: "file", label: "文件与目录" },
  { id: "symbol", label: "符号", prefix: "@" },
  { id: "line", label: "行号", prefix: ":" },
  { id: "command", label: "命令", prefix: ">" },
  { id: "commit", label: "提交", prefix: "#", gitOnly: true },
];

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
            <QuickOpenSymbolList
              currentPath={currentPath}
              symbolLoading={symbolLoading}
              symbolHits={symbolHits}
              symbolGroups={symbolGroups}
              onOpen={onOpen}
            />
          ) : mode === "commit" ? (
            <QuickOpenCommitList
              commitId={commitId}
              commitItems={commitItems}
              commitsLoading={commitsLoading}
              onOpenCommit={onOpenCommit}
            />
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
          ) : (
            <QuickOpenFileList
              totalFiles={totalFiles}
              fileQuery={fileQuery}
              fileView={fileView}
              recent={recent}
              recentChanged={recentChanged}
              line={line}
              changeMap={changeMap}
              openTabSet={openTabSet}
              onOpen={onOpen}
              onReveal={onReveal}
              enterFolder={enterFolder}
            />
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

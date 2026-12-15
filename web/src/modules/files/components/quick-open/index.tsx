"use client";

import { ChevronRight, Clock, CornerDownLeft, FileCode2, FileDiff, GitCommitHorizontal } from "lucide-react";

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";

import { SYMBOL_BADGE } from "../../symbols";
import { HighlightedPath } from "../highlighted-path";
import { useService } from "./use-service";

/**
 * Cmd/Ctrl+P. Fuzzy file finder; `name:42` opens at a line, `:42` jumps in the
 * current file, `>` runs a command (⌘⇧P opens with it), `#` opens a commit.
 */
export function QuickOpen() {
  const {
    inputRef,
    mode,
    commandHits,
    runCommand,
    symbolHits,
    symbolLoading,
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
  } = useService();

  return (
    <CommandDialog
      open={open}
      onOpenChange={close}
      title="快速打开文件"
      description="按文件名查找"
      // anchored near the top so the input box never jumps as result counts change
      className="top-[14vh] translate-y-0 sm:max-w-2xl"
    >
      <Command shouldFilter={false} loop>
        <CommandInput
          ref={inputRef}
          value={input}
          onValueChange={setInput}
          onKeyDown={onInputKeyDown}
          onFocus={onInputFocus}
          placeholder="按文件名查找　@ 符号　:42 跳到行　> 命令　# 提交号"
        />
        <CommandList className="max-h-[min(60vh,28rem)]">
          {mode === "command" ? (
            commandHits.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的命令</div>
            ) : (
              <CommandGroup heading="命令">
                {commandHits.map((c) => (
                  <CommandItem key={c.id} value={c.id} onSelect={() => runCommand(c)} className="gap-2.5">
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                    <span className="truncate">{c.label}</span>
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
            ) : (
              <CommandGroup
                heading={`${currentPath.split("/").pop()} 中的符号（${symbolHits.length > 100 ? `前 100 / ${symbolHits.length}` : symbolHits.length}）`}
              >
                {symbolHits.slice(0, 100).map((s) => {
                  const badge = SYMBOL_BADGE[s.kind];
                  return (
                    <CommandItem
                      key={`${s.kind}:${s.name}:${s.line}`}
                      value={`${s.name}:${s.line}`}
                      onSelect={() => onOpen(currentPath, s.line)}
                      className="gap-2.5"
                    >
                      <span
                        title={badge.label}
                        className="flex h-4 min-w-6 shrink-0 items-center justify-center rounded bg-chrome-active px-1 font-mono text-[10.5px] font-medium text-muted-foreground"
                      >
                        {badge.short}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{s.name}</span>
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
            commitId ? (
              <CommandGroup>
                <CommandItem value="open-commit" onSelect={() => onOpenCommit(commitId)} className="gap-2.5">
                  <GitCommitHorizontal className="size-3.5 text-muted-foreground" />
                  打开提交 <span className="font-mono">{commitId}</span>
                </CommandItem>
              </CommandGroup>
            ) : (
              <div className="py-6 text-center text-sm text-muted-foreground">输入提交号（至少 4 位十六进制）</div>
            )
          ) : gotoLineOnly ? (
            <CommandGroup>
              <CommandItem value="goto-line" onSelect={() => onOpen(currentPath!, line)}>
                <CornerDownLeft className="text-muted-foreground" />
                跳到第 {line} 行
                <span data-slot="command-shortcut" className="ml-auto truncate font-mono text-xs text-muted-foreground">
                  {currentPath}
                </span>
              </CommandItem>
            </CommandGroup>
          ) : totalFiles === null ? (
            <div className="py-6 text-center text-sm text-muted-foreground">正在读取文件列表…</div>
          ) : !query ? (
            recent.length > 0 || recentChanged.length > 0 ? (
              <>
                {recent.length > 0 && (
                  <CommandGroup heading="最近打开">
                    {recent.map((p) => (
                      <CommandItem key={p} value={p} onSelect={() => onOpen(p, line)} className="gap-2.5">
                        <Clock className="size-3.5 text-muted-foreground" />
                        <HighlightedPath path={p} positions={[]} />
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                {recentChanged.length > 0 && (
                  <CommandGroup heading="当前改动">
                    {recentChanged.map((c) => (
                      <CommandItem
                        key={c.path}
                        value={c.path}
                        onSelect={() => onOpen(c.path, line)}
                        className="gap-2.5"
                      >
                        <FileDiff className="size-3.5 text-git-mod" />
                        <HighlightedPath path={c.path} positions={[]} />
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </>
            ) : (
              <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                输入文件名的一部分，比如 <span className="font-mono text-foreground">btn</span> 能找到 button.tsx
              </div>
            )
          ) : (
            <>
              <CommandEmpty>没有匹配的文件</CommandEmpty>
              <CommandGroup heading={`${hits.length >= 60 ? "前 60 个" : `${hits.length} 个`}匹配`}>
                {hits.map((h) => (
                  <CommandItem key={h.path} value={h.path} onSelect={() => onOpen(h.path, line)} className="gap-2.5">
                    <FileCode2 className="text-muted-foreground" />
                    <HighlightedPath path={h.path} positions={h.positions} />
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
        <div className="flex items-center gap-3 border-t px-3 py-2 text-[11.5px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            选择
          </span>
          <span className="flex items-center gap-1">
            <Kbd>↵</Kbd>
            打开
          </span>
          <span className="flex items-center gap-1">
            <Kbd>esc</Kbd>
            关闭
          </span>
          <span className="ml-auto">
            {mode === "symbol"
              ? `${symbolHits.length.toLocaleString()} 个符号`
              : totalFiles !== null && `${totalFiles.toLocaleString()} 个文件`}
          </span>
        </div>
      </Command>
    </CommandDialog>
  );
}

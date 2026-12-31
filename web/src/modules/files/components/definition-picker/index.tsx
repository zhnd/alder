"use client";

import { Braces, Eye, EyeOff, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { CHIP } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { basename, NAV_KIND_BADGE, SCOPE_LABEL, SOURCE_LABEL } from "./libs";
import { useService } from "./use-service";

/**
 * Shown when Cmd/Ctrl+click finds zero or several candidate definitions, or
 * when Alt/Option+click (or Cmd+click on a declaration) lists AST-verified references.
 */
export function DefinitionPicker() {
  const {
    mode,
    name,
    canSwitchMode,
    candidates,
    references,
    refGroups,
    importCount,
    visibleRefCount,
    hideImports,
    toggleHideImports,
    close,
    onOpen,
    onSwitchMode,
    onOpenGlobalSearch,
  } = useService();

  const isRefs = mode === "references";
  const loading = isRefs ? references === null : candidates === null;

  return (
    <CommandDialog
      open={name !== null}
      onOpenChange={(o) => !o && close()}
      title={isRefs ? `${name ?? ""} 的引用` : `${name ?? ""} 的定义`}
      description={isRefs ? "选择要跳转的引用" : "选择要跳转的定义"}
      className="sm:max-w-2xl"
    >
      <Command shouldFilter={false} loop>
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
          <Braces className="size-4 shrink-0 text-muted-foreground" />
          <span className="max-w-44 truncate font-mono text-[13px] font-medium">{name}</span>

          {canSwitchMode && (
            <div className="flex items-center rounded-md bg-muted/60 p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => onSwitchMode("definitions")}
                className={cn(
                  "rounded px-2 py-0.5 transition-colors",
                  !isRefs ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                定义
              </button>
              <button
                type="button"
                onClick={() => onSwitchMode("references")}
                className={cn(
                  "rounded px-2 py-0.5 transition-colors",
                  isRefs ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                引用
              </button>
            </div>
          )}

          <span className="text-[11.5px] text-muted-foreground">
            {loading
              ? isRefs
                ? "查找引用中…"
                : "查找定义中…"
              : isRefs && references
                ? `${SCOPE_LABEL[references.scope]} · ${visibleRefCount}${references.truncated ? "+" : ""} 处`
                : `${candidates?.length ?? 0} 个可能的定义`}
          </span>

          <div className="ml-auto flex items-center gap-1">
            {isRefs && importCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={toggleHideImports}
                className="h-6 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
                title={hideImports ? "显示 import / use 语句" : "隐藏 import / use 语句"}
              >
                {hideImports ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
                {hideImports ? `显示导入 (${importCount})` : "隐藏导入"}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenGlobalSearch}
              className="h-6 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
              title="在全局搜索面板中查找此符号"
            >
              <Search className="size-3" />
              全局搜索
            </Button>
          </div>
        </div>

        <CommandList className="max-h-[min(60vh,30rem)]">
          {!loading && !isRefs && candidates && candidates.length === 0 && <CommandEmpty>没有找到定义</CommandEmpty>}
          {!loading && isRefs && refGroups.length === 0 && <CommandEmpty>没有找到引用</CommandEmpty>}

          {!isRefs && candidates && candidates.length > 0 && (
            <CommandGroup>
              {candidates.map((c) => {
                const badge = NAV_KIND_BADGE[c.kind];
                return (
                  <CommandItem
                    key={`${c.path}:${c.line}:${c.col}`}
                    value={`${c.path}:${c.line}:${c.col}`}
                    onSelect={() => onOpen(c.path, c.line)}
                    className="flex-col items-stretch gap-0.5"
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          CHIP,
                          "w-7 justify-center bg-muted/80 font-mono text-[10.5px] text-muted-foreground",
                        )}
                        title={badge.label}
                      >
                        {badge.short}
                      </span>
                      <span className="shrink-0 font-medium">{basename(c.path)}</span>
                      {c.container && (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{c.container}</span>
                      )}
                      <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground">
                        {c.path}:{c.line}
                      </span>
                      <span className={cn(CHIP, "ml-auto shrink-0 bg-muted/60 text-[10.5px] text-muted-foreground")}>
                        {SOURCE_LABEL[c.source]}
                      </span>
                    </span>
                    <code className="truncate pl-8.5 font-mono text-[12px] text-foreground/75">{c.text.trim()}</code>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          {isRefs &&
            refGroups.map((group) => (
              <CommandGroup key={group.id} heading={`${group.label} (${group.hits.length})`}>
                {group.hits.map((h) => (
                  <CommandItem
                    key={`${group.id}:${h.path}:${h.line}:${h.col}`}
                    value={`${group.id}:${h.path}:${h.line}:${h.col}`}
                    onSelect={() => onOpen(h.path, h.line)}
                    className="flex-col items-stretch gap-0.5"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="shrink-0 font-medium">{basename(h.path)}</span>
                      <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground">
                        {h.path}:{h.line}
                      </span>
                      {h.kind === "import" && (
                        <span className={cn(CHIP, "ml-auto shrink-0 bg-muted/60 text-[10.5px] text-muted-foreground")}>
                          导入
                        </span>
                      )}
                    </span>
                    <code className="truncate font-mono text-[12px] text-foreground/75">{h.text.trim()}</code>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

"use client";

import { Braces, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";

import { useService } from "./use-service";

/** Shown when Cmd/Ctrl+click finds zero or several candidate definitions (`useGoToDefinition`). */
export function DefinitionPicker() {
  const { name, candidates, close, onOpen, onFindReferences } = useService();
  return (
    <CommandDialog
      open={name !== null}
      onOpenChange={(o) => !o && close()}
      title={`${name ?? ""} 的定义`}
      description="选择要跳转的定义"
      className="sm:max-w-2xl"
    >
      <Command shouldFilter={false} loop>
        <div className="flex items-center gap-2 border-b px-3 py-2.5">
          <Braces className="size-4 text-muted-foreground" />
          <span className="font-mono text-[13px]">{name}</span>
          <span className="text-xs text-muted-foreground">
            {candidates === null ? "查找定义中…" : `${candidates.length} 个可能的定义`}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={onFindReferences}
            className="ml-auto h-6 gap-1 px-2 text-[12px] text-muted-foreground hover:text-foreground"
            title="在全局搜索中查找此符号的所有引用（也可直接 ⌥+点击 标识符）"
          >
            <Search className="size-3" />
            查找所有引用
          </Button>
        </div>
        <CommandList className="max-h-[min(60vh,28rem)]">
          {candidates !== null && <CommandEmpty>没有找到定义</CommandEmpty>}
          {candidates && candidates.length > 0 && (
            <CommandGroup>
              {candidates.map((c) => (
                <CommandItem
                  key={`${c.path}:${c.line}`}
                  value={`${c.path}:${c.line}`}
                  onSelect={() => onOpen(c.path, c.line)}
                  className="flex-col items-stretch gap-0.5"
                >
                  <span className="flex items-baseline gap-2">
                    <span className="shrink-0">{c.path.split("/").pop()}</span>
                    <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground">
                      {c.path}:{c.line}
                    </span>
                  </span>
                  <code className="truncate font-mono text-[12.5px] text-foreground/70">{c.text.trim()}</code>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

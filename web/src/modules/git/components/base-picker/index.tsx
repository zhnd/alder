"use client";

import { Check, ChevronsUpDown, Cloud, GitBranch, GitCommitHorizontal, Tag } from "lucide-react";
import type { RefLabel } from "@/api";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { Props } from "./types";
import { useService } from "./use-service";

const icon = (r: RefLabel) =>
  r.kind === "tag" ? (
    <Tag className="size-3.5" />
  ) : r.kind === "remote" ? (
    <Cloud className="size-3.5" />
  ) : (
    <GitBranch className="size-3.5" />
  );

/** Searchable ref picker: repos carry thousands of branches, so the app filters. */
export function BasePicker(props: Props) {
  const { value, suggestions, placeholder = "选择分支", ariaLabel } = props;
  const { open, setOpen, q, setQ, refs, filteredRefs, pick, isSha, queryRef } = useService(props);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={ariaLabel}
          className="h-7 min-w-0 flex-1 justify-between gap-2 px-2 font-mono text-[12.5px]"
        >
          <span className="truncate">{value ? (isSha ? value.slice(0, 10) : value) : placeholder}</span>
          <ChevronsUpDown className="size-3 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <Command shouldFilter={false}>
          <CommandInput value={q} onValueChange={setQ} placeholder="搜索分支、标签，或输入提交号 / HEAD~3" />
          <CommandList>
            {queryRef && (
              <CommandGroup heading="指定引用">
                <CommandItem
                  value={`ref:${queryRef}`}
                  onSelect={() => pick(queryRef)}
                  className="font-mono text-[13px]"
                >
                  <GitCommitHorizontal className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    使用 {queryRef.length > 16 ? queryRef.slice(0, 10) : queryRef}
                  </span>
                  {queryRef === value && <Check className="ml-auto size-3.5 shrink-0" />}
                </CommandItem>
              </CommandGroup>
            )}
            {!q && suggestions.length > 0 && (
              <CommandGroup heading="常用">
                {suggestions.map((s) => (
                  <CommandItem key={s} value={`s:${s}`} onSelect={() => pick(s)} className="font-mono text-[13px]">
                    {s.includes("/") ? (
                      <Cloud className="size-3.5 shrink-0" />
                    ) : (
                      <GitBranch className="size-3.5 shrink-0" />
                    )}
                    <span className="min-w-0 truncate">{s}</span>
                    {s === value && <Check className="ml-auto size-3.5 shrink-0" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandEmpty>
              {refs.error ? `加载分支失败：${refs.error.message}` : refs.isLoading ? "搜索中…" : "没有匹配的分支"}
            </CommandEmpty>
            {filteredRefs.length > 0 && (
              <CommandGroup heading={q ? "匹配" : "最近更新的分支"}>
                {filteredRefs.map((r) => (
                  <CommandItem
                    key={`${r.kind}:${r.name}`}
                    value={`${r.kind}:${r.name}`}
                    onSelect={() => pick(r.name)}
                    className="font-mono text-[13px]"
                  >
                    {icon(r)}
                    <span className="min-w-0 truncate">{r.name}</span>
                    {r.name === value && <Check className="ml-auto size-3.5 shrink-0" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

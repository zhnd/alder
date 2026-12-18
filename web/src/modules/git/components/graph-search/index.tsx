"use client";

import { Calendar, Search, SlidersHorizontal, X } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SEARCH_FIELD } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { DATE_PRESETS, QUERY_TOKENS } from "./constants";
import { useService } from "./use-service";

/** The search box: typing re-renders only this; the graph follows once typing pauses. */
export function GraphSearch({ worktree }: { worktree: string }) {
  const { text, setText, onKeyDown, clear, open, setOpen, inputRef, activeSince, hasDate, applyDate, insertToken } =
    useService({ worktree });
  return (
    <InputGroup className={cn(SEARCH_FIELD, "h-8 max-w-md flex-1")}>
      <InputGroupAddon>
        <Search className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="搜索说明、@作者、file:路径、diff:内容、after:日期"
        aria-label="搜索提交"
        spellCheck={false}
        className="text-[13px]"
      />
      <InputGroupAddon align="inline-end" className="gap-0.5">
        {text && (
          <InputGroupButton size="icon-xs" aria-label="清除搜索" onClick={clear}>
            <X className="size-3.5" />
          </InputGroupButton>
        )}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <InputGroupButton
              size="icon-xs"
              aria-label="筛选条件与日期预设"
              title="筛选语法与日期预设"
              className={cn(hasDate && "bg-chrome-active text-foreground")}
            >
              <SlidersHorizontal className="size-3.5" />
            </InputGroupButton>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 gap-3 p-3 text-[12.5px]">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-medium text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Calendar className="size-3" />
                  按日期范围
                </span>
                {hasDate && (
                  <button type="button" onClick={() => applyDate(null)} className="text-signal hover:underline">
                    清除日期
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1">
                {DATE_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => applyDate(activeSince === preset.value ? null : preset.value)}
                    className={cn(
                      "rounded-md border border-border/70 px-2 py-1 text-left transition-colors hover:bg-chrome-hover",
                      activeSince === preset.value && "border-signal/40 bg-signal-soft text-foreground",
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5 border-t border-border/70 pt-2.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">插入筛选前缀</div>
              <div className="flex flex-wrap gap-1">
                {QUERY_TOKENS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    title={item.hint}
                    onClick={() => insertToken(item.token)}
                    className="rounded-md bg-chrome-hover px-1.5 py-0.5 font-mono text-[11.5px] text-foreground/85 transition-colors hover:bg-chrome-active"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                含空格时加双引号，如 <code className="font-mono">diff:"foo bar"</code>
              </p>
            </div>
          </PopoverContent>
        </Popover>
      </InputGroupAddon>
    </InputGroup>
  );
}

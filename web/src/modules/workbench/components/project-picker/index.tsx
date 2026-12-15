"use client";

import { Check, ChevronsUpDown, Plus, X } from "lucide-react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { WIDGET } from "../../constants";
import type { ProjectEntry } from "../../projects-store";
import { AddActionIcon } from "../add-action-icon";
import { PathForm } from "../path-form";
import { ProjectAvatar } from "../project-avatar";
import { avatarHue } from "../project-avatar/libs";
import { useService } from "./use-service";

/**
 * Compact project switcher in the title bar: shows the active project and opens
 * a searchable menu of all saved projects plus ways to add or remove one.
 */
export function ProjectPicker() {
  const { open, setOpen, project, current, opened, others, adder, remove, select, escapeKeyDown } = useService();

  const row = (p: ProjectEntry) => (
    <CommandItem key={p.id} value={`${p.name} ${p.path}`} onSelect={() => select(p.id)} className="group">
      <ProjectAvatar name={p.name} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("min-w-0 truncate", p.id === project && "font-semibold")}>{p.name}</span>
          {p.error && (
            <span className="shrink-0 text-[11.5px] text-destructive" title={p.error}>
              找不到
            </span>
          )}
        </span>
        <span className="truncate font-mono text-[11.5px] text-muted-foreground">{p.path}</span>
      </div>
      {p.id === project && <Check className="size-3.5 shrink-0 text-foreground" aria-label="当前项目" />}
      <button
        type="button"
        aria-label={`从 Alder 移除 ${p.name}`}
        title="从 Alder 移除（不删除文件）"
        className="invisible rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground group-hover:visible group-data-[selected=true]:visible"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          remove(p);
        }}
      >
        <X className="size-3.5" />
      </button>
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {current ? (
          <button
            type="button"
            className="flex h-8 max-w-48 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13.5px] font-medium text-foreground transition-colors select-none hover:bg-chrome-hover data-[state=open]:bg-chrome-active"
            aria-label="打开项目"
            title={current.error ? `${current.path}（${current.error}）` : `${current.path}（切换或添加项目）`}
          >
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ background: avatarHue(current.name) }}
              aria-hidden
            />
            <span className={cn("truncate", current.error && "line-through decoration-muted-foreground/60")}>
              {current.name}
            </span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            className={cn(WIDGET, "shrink-0 gap-1.5 px-2.5 text-[13px] text-muted-foreground hover:text-foreground")}
            aria-label="打开项目"
            title="打开或添加项目"
          >
            <Plus className="size-3.5" />
            <span>打开项目</span>
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0" onEscapeKeyDown={escapeKeyDown}>
        <Command>
          <CommandInput placeholder="查找项目" />
          <CommandList>
            <CommandEmpty>没有匹配的项目</CommandEmpty>
            {opened.length > 0 && <CommandGroup heading="最近打开">{opened.map(row)}</CommandGroup>}
            {others.length > 0 && <CommandGroup heading="其他项目">{others.map(row)}</CommandGroup>}
            <CommandSeparator />
            {/* the same actions as the empty page; always shown, whatever the search */}
            <CommandGroup>
              {adder.actions.map((a) => (
                <CommandItem
                  key={a.key}
                  forceMount
                  value={a.label}
                  onSelect={a.run}
                  disabled={a.disabled}
                  className="whitespace-nowrap"
                >
                  <AddActionIcon action={a} className="text-muted-foreground" />
                  <span>{a.label}</span>
                  <span className="ml-auto min-w-0 truncate text-[11.5px] text-muted-foreground">{a.hint}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {adder.typing && (
          <PathForm onSubmit={adder.addPath} onCancel={adder.stopTyping} busy={adder.busy} className="border-t p-2" />
        )}
      </PopoverContent>
    </Popover>
  );
}

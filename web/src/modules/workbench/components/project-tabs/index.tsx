"use client";

import { X } from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";

import { avatarHue } from "../project-avatar/libs";
import { ProjectPicker } from "../project-picker";
import { useService } from "./use-service";

/**
 * The open projects, one tab each, and the picker to open more. Each project
 * comes back to the worktree and page it showed last. Closing a tab keeps the
 * project in Alder; middle-click closes too.
 */
export function ProjectTabs() {
  const { tabs, project, strip, select, closeTab, closeOthers, remove } = useService();

  return (
    <div className="flex min-w-0 shrink items-center gap-1">
      <div
        ref={strip.ref}
        role="tablist"
        aria-label="打开的项目"
        onKeyDown={strip.onKeyDown}
        className={cn("flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]", strip.fadeClass)}
      >
        {tabs.map((p) => {
          const isActive = p.id === project;
          return (
            <ContextMenu key={p.id}>
              <ContextMenuTrigger asChild>
                <div
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  title={p.error ? `${p.path}（${p.error}）` : p.path}
                  onClick={() => select(p.id)}
                  onKeyDown={(e) => e.key === "Enter" && select(p.id)}
                  onAuxClick={(e) => e.button === 1 && closeTab(p.id)}
                  className={cn(
                    "group flex h-8 max-w-56 shrink-0 cursor-default items-center gap-2 rounded-lg pr-1 pl-2.5 text-[13.5px] text-muted-foreground transition-colors select-none hover:bg-chrome-hover hover:text-foreground",
                    isActive && "bg-chrome-active font-medium text-foreground hover:bg-chrome-active",
                  )}
                >
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: avatarHue(p.name) }}
                    aria-hidden
                  />
                  <span className={cn("truncate", p.error && "line-through decoration-muted-foreground/60")}>
                    {p.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`关闭 ${p.name}`}
                    title="关闭标签（项目仍保留在 Alder 里）"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(p.id);
                    }}
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-chrome-active hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100",
                      isActive && "opacity-100",
                    )}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => closeTab(p.id)}>关闭</ContextMenuItem>
                <ContextMenuItem disabled={tabs.length < 2} onSelect={() => closeOthers(p.id)}>
                  关闭其他
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => remove(p)}>从 Alder 移除</ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
      <ProjectPicker />
    </div>
  );
}

"use client";

import { Braces, ListTree, Search, X } from "lucide-react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CHIP } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { basename, dirname, NAV_KIND_BADGE, SOURCE_LABEL, snippetParts } from "../../nav-libs";
import { useService } from "./use-service";

/**
 * Compact cursor-anchored popover shown when Cmd/Ctrl+click finds 0 or several
 * candidate definitions. Portaled to `document.body` above modals (`z-[60]`)
 * with `pointer-events-auto` so disambiguation also works cleanly inside GitDetailDialog.
 */
export function DefinitionPicker() {
  const {
    popup,
    candidates,
    loading,
    activeIndex,
    setActiveIndex,
    position,
    popoverWidth,
    popoverRef,
    listRef,
    close,
    onSelect,
    onFindReferences,
    onGlobalSearch,
  } = useService();

  if (!popup || typeof document === "undefined") return null;

  const isEmpty = !loading && (!candidates || candidates.length === 0);

  return createPortal(
    <div
      ref={popoverRef}
      data-definition-picker=""
      role="dialog"
      aria-label={`${popup.name} 的定义`}
      style={{
        left: position.left,
        top: position.top,
        bottom: position.bottom,
        width: popoverWidth,
      }}
      className="pointer-events-auto fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border/90 bg-popover shadow-lg ring-1 ring-foreground/[0.04]"
    >
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/70 bg-chrome/50 px-2.5">
        <Braces className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="max-w-44 truncate font-mono text-[12.5px] font-medium">{popup.name}</span>
        <span className="text-[11.5px] text-muted-foreground">
          {loading ? "查找定义中…" : `${candidates?.length ?? 0} 个定义`}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          {!isEmpty && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onFindReferences}
              className="h-6 gap-1 px-1.5 text-[11.5px] text-muted-foreground hover:text-foreground"
              title="在右侧引用面板中查看所有引用"
            >
              <ListTree className="size-3" />
              查引用
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="关闭"
            onClick={close}
            className="size-6 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div ref={listRef} style={{ maxHeight: Math.max(120, position.maxHeight - 36) }} className="overflow-y-auto p-1">
        {loading ? (
          <div className="space-y-2 px-2.5 py-2.5">
            <Skeleton className="h-3 w-3/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ) : isEmpty ? (
          <div className="flex items-center justify-between gap-2 px-2.5 py-2.5 text-[12.5px] text-muted-foreground">
            <span>未找到明确定义</span>
            <div className="flex items-center gap-1">
              <Button variant="secondary" size="sm" onClick={onFindReferences} className="h-6 gap-1 px-2 text-[11.5px]">
                <ListTree className="size-3" />
                查找引用
                <kbd className="ml-0.5 font-sans text-[10px] opacity-65">↵</kbd>
              </Button>
              <Button variant="ghost" size="sm" onClick={onGlobalSearch} className="h-6 gap-1 px-2 text-[11.5px]">
                <Search className="size-3" />
                全局搜索
              </Button>
            </div>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {candidates?.map((c, idx) => {
              const badge = NAV_KIND_BADGE[c.kind];
              const dir = dirname(c.path);
              const parts = snippetParts(c.text, [[c.col, c.end_col]]);
              const active = idx === activeIndex;
              return (
                <li key={`${c.path}:${c.line}:${c.col}`}>
                  <button
                    type="button"
                    data-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => onSelect(c.path, c.line)}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors",
                      active ? "bg-chrome-active" : "hover:bg-chrome-hover",
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-[12.5px]">
                      <span
                        className={cn(
                          CHIP,
                          "w-6 justify-center bg-muted/80 font-mono text-[10px] text-muted-foreground",
                        )}
                        title={badge.label}
                      >
                        {badge.short}
                      </span>
                      <span className="shrink-0 font-medium text-foreground">{basename(c.path)}</span>
                      {c.container && (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{c.container}</span>
                      )}
                      <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                        {dir ? `${dir}:${c.line}` : `:${c.line}`}
                      </span>
                      <span className={cn(CHIP, "ml-auto shrink-0 bg-muted/60 text-[10px] text-muted-foreground")}>
                        {SOURCE_LABEL[c.source]}
                      </span>
                    </span>
                    <code className="truncate pl-7.5 font-mono text-[12px] text-foreground/80">
                      {parts.map((p, i) =>
                        typeof p === "string" ? (
                          // biome-ignore lint/suspicious/noArrayIndexKey: static snippet parts
                          <span key={i}>{p}</span>
                        ) : (
                          <mark key={p.key} className="rounded-[2px] bg-git-mod/20 text-foreground">
                            {p.text}
                          </mark>
                        ),
                      )}
                    </code>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}

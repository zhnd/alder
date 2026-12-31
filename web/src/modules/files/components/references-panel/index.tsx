"use client";

import { ArrowDown, ArrowUp, Braces, ChevronsDownUp, ChevronsUpDown, Eye, EyeOff, Search, X } from "lucide-react";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { FileRow, LineRow, SectionRow } from "./rows";
import { useService } from "./use-service";

/**
 * Persistent right-side References Inspector drawer (GitHub Code View style).
 * Stays open beside the editor without replacing the left file tree; clicking
 * or stepping through hits updates the main editor live.
 */
export function ReferencesPanel() {
  const {
    panel,
    result,
    loading,
    scopeLabel,
    ownsF4,
    width,
    resizing,
    onResizeStart,
    filterText,
    filterQuery,
    setFilterText,
    clearFilter,
    hasFilter,
    hideImports,
    toggleHideImports,
    importCount,
    uniqueFileCount,
    totalHits,
    totalLines,
    activePosition,
    allCollapsed,
    canToggleAll,
    toggleFile,
    toggleAllFiles,
    rows,
    activeKey,
    onOpenHit,
    step,
    onListKeyDown,
    onFilterKeyDown,
    onOpenGlobalSearch,
    close,
    scroller,
    totalSize,
    items,
  } = useService();

  if (!panel) return null;

  return (
    <aside
      aria-label={`${panel.name} 的引用`}
      style={{ width, maxWidth: "45vw" }}
      className="relative flex h-full min-h-0 shrink-0 flex-col pl-2"
    >
      {/* Left-edge drag handle for smooth width resizing */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="调整引用面板宽度"
        onPointerDown={onResizeStart}
        className={cn(
          "group absolute inset-y-2 left-0.5 z-10 flex w-2 cursor-col-resize items-center justify-center border-0 bg-transparent p-0 focus:outline-none",
          resizing && "select-none",
        )}
      >
        <span
          className={cn(
            "h-12 w-0.5 rounded-full transition-colors",
            resizing ? "bg-foreground/35" : "bg-transparent group-hover:bg-foreground/20",
          )}
        />
      </button>

      {/* Header: symbol identity + continuous stepping + utilities */}
      <div className="flex h-11 shrink-0 items-center gap-1.5 px-2">
        <Braces className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 truncate font-mono text-[13px] font-semibold tracking-tight" title={panel.name}>
          {panel.name}
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {totalLines > 0 && (
            <>
              {activePosition !== null && (
                <span className="mr-1 text-[11px] text-muted-foreground tabular-nums">
                  {activePosition}/{totalLines}
                </span>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="上一处引用"
                    onClick={() => step(-1)}
                    className="size-6 text-muted-foreground hover:text-foreground"
                  >
                    <ArrowUp className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{ownsF4 ? "上一处引用 (⇧F4)" : "上一处引用"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="下一处引用"
                    onClick={() => step(1)}
                    className="size-6 text-muted-foreground hover:text-foreground"
                  >
                    <ArrowDown className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{ownsF4 ? "下一处引用 (F4)" : "下一处引用"}</TooltipContent>
              </Tooltip>
            </>
          )}
          {canToggleAll && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={allCollapsed ? "展开全部文件" : "折叠全部文件"}
                  onClick={toggleAllFiles}
                  className="size-6 text-muted-foreground hover:text-foreground"
                >
                  {allCollapsed ? <ChevronsUpDown className="size-3.5" /> : <ChevronsDownUp className="size-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{allCollapsed ? "展开全部文件" : "折叠全部文件"}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="在全局搜索中打开"
                onClick={onOpenGlobalSearch}
                className="size-6 text-muted-foreground hover:text-foreground"
              >
                <Search className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>在全局搜索中打开</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="关闭引用面板"
                onClick={close}
                className="size-6 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>关闭</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Filter input */}
      <div className="shrink-0 px-2 pb-2">
        <div className="relative flex items-center">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={onFilterKeyDown}
            placeholder="按路径或代码过滤"
            aria-label="过滤引用结果"
            className="h-7.5 w-full rounded-lg border border-border/70 bg-background/80 pr-7 pl-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 focus:border-ring focus:outline-none"
          />
          {filterText && (
            <button
              type="button"
              aria-label="清除过滤"
              onClick={clearFilter}
              className="absolute right-1.5 flex size-4.5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Summary + semantic toggles */}
      <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-1.5 text-[11.5px] text-muted-foreground">
        <span className="min-w-0 truncate tabular-nums">
          {loading
            ? "查找引用中…"
            : `${scopeLabel ? `${scopeLabel} · ` : ""}${uniqueFileCount} 文件，${totalHits}${result?.truncated ? "+" : ""} 处`}
        </span>
        {!loading && importCount > 0 && (
          <button
            type="button"
            aria-pressed={hideImports}
            onClick={toggleHideImports}
            title={hideImports ? "显示 import / use 语句" : "隐藏 import / use 语句"}
            className={cn(
              "ml-auto flex h-5.5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] transition-colors",
              hideImports
                ? "bg-chrome-active text-foreground"
                : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
            )}
          >
            {hideImports ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
            {hideImports ? `已隐藏导入 (${importCount})` : "隐藏导入"}
          </button>
        )}
      </div>

      {!loading && result?.truncated && (
        <div className="mx-2 mb-1.5 flex items-center justify-between gap-2 rounded-md bg-chrome-active/70 px-2 py-1 text-[11px] text-muted-foreground">
          <span className="truncate">结果过多，仅显示前一部分</span>
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline"
          >
            全局搜索
          </button>
        </div>
      )}

      {/* Virtualized grouped references tree */}
      {loading ? (
        <PaneSkeleton rows={7} className="px-2.5 py-2" />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-start gap-1 px-1">
          <PaneMessage>{hasFilter ? "没有符合过滤条件的引用" : "没有找到引用"}</PaneMessage>
          {!hasFilter && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenGlobalSearch}
              className="ml-2 h-7 gap-1.5 px-2 text-[12px] text-muted-foreground hover:text-foreground"
            >
              <Search className="size-3.5" />
              尝试全局文本搜索
            </Button>
          )}
        </div>
      ) : (
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          <div
            role="listbox"
            tabIndex={0}
            aria-label="引用列表"
            onKeyDown={onListKeyDown}
            className="relative focus:outline-none"
            style={{ height: totalSize }}
          >
            {items.map((v) => {
              const row = rows[v.index];
              return (
                <div key={v.key} className="absolute inset-x-0" style={{ top: v.start, height: v.size }}>
                  {row.kind === "section" ? (
                    <SectionRow label={row.label} count={row.count} />
                  ) : row.kind === "file" ? (
                    <FileRow group={row.group} open={row.open} filterQuery={filterQuery} onToggle={toggleFile} />
                  ) : (
                    <LineRow
                      hit={row.hit}
                      active={row.key === activeKey}
                      filterQuery={filterQuery}
                      onOpen={onOpenHit}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

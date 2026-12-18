"use client";

import { CaseSensitive, ChevronDown, ChevronUp, Regex, Search, TextSelect, WholeWord, X } from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { FindBarProps, FindOverviewRulerProps } from "./types";
import { useService } from "./use-service";

const TOGGLE_BTN =
  "flex size-5.5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-active hover:text-foreground aria-pressed:bg-signal-soft aria-pressed:text-signal";

const ACTION_BTN =
  "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-35";

/**
 * Floating in-viewer find bar (`⌘F`), modeled on VS Code & WebStorm:
 * inset query field with inline Case / Whole Word / Regex toggles, optional
 * Find-in-Selection scope (`⌥⌘L`), `↑`/`↓` search history, compact match counter,
 * exact regex error tooltip, and next/prev navigation.
 */
export function FindBar(props: FindBarProps) {
  const {
    open,
    options,
    matchCount,
    activeIndex,
    invalidRegex,
    regexError,
    truncated,
    hasSelection,
    inSelection,
    onToggleInSelection,
    onStep,
    onClose,
  } = props;
  const { inputRef, onKeyDown, setQuery, clear, toggle, toggleSelection, shortcuts } = useService(props);
  if (!open) return null;

  const hasQuery = options.query.length > 0;
  const noResults = hasQuery && !invalidRegex && matchCount === 0;
  const showSelectionToggle = !!(onToggleInSelection && (hasSelection || inSelection));

  const countText =
    matchCount > 0 ? `${activeIndex + 1} / ${matchCount.toLocaleString()}${truncated ? "+" : ""}` : "无结果";

  return (
    <search
      data-search-panel=""
      aria-label="在文件中查找"
      className="absolute top-2.5 right-5 z-30 flex items-center gap-1 rounded-xl border border-border/90 bg-popover p-1 text-[12.5px] shadow-lg ring-1 ring-foreground/[0.04]"
    >
      <div
        className={cn(
          "flex items-center gap-0.5 rounded-lg border bg-chrome-hover/70 pr-0.5 pl-2 transition-colors focus-within:bg-background focus-within:ring-2",
          invalidRegex
            ? "border-destructive/70 focus-within:border-destructive focus-within:ring-destructive/15"
            : noResults
              ? "border-caution/60 focus-within:border-caution/80 focus-within:ring-caution/15"
              : "border-transparent focus-within:border-signal/60 focus-within:ring-signal/15",
        )}
      >
        <Search className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          value={options.query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="查找（↑↓ 历史）"
          aria-label="查找"
          spellCheck={false}
          autoComplete="off"
          className={cn(
            "h-6 w-44 bg-transparent px-1 font-mono text-[12.5px] text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/75 sm:w-52",
            invalidRegex && "text-destructive",
          )}
        />
        {hasQuery && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="清空查找内容"
            title="清空"
            onClick={clear}
            className="flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:bg-chrome-active hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
        <div className="ml-0.5 flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="区分大小写"
                aria-pressed={options.matchCase}
                onClick={() => toggle("matchCase")}
                className={TOGGLE_BTN}
              >
                <CaseSensitive className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">区分大小写 ({shortcuts.matchCase})</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="全字匹配"
                aria-pressed={options.wholeWord}
                onClick={() => toggle("wholeWord")}
                className={TOGGLE_BTN}
              >
                <WholeWord className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">全字匹配 ({shortcuts.wholeWord})</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="使用正则表达式"
                aria-pressed={options.regex}
                onClick={() => toggle("regex")}
                className={TOGGLE_BTN}
              >
                <Regex className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">正则表达式 ({shortcuts.regex})</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {showSelectionToggle && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="在选中区域查找"
              aria-pressed={!!inSelection}
              onClick={toggleSelection}
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground aria-pressed:bg-signal-soft aria-pressed:text-signal",
              )}
            >
              <TextSelect className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">在选中行中查找 ({shortcuts.inSelection})</TooltipContent>
        </Tooltip>
      )}

      {hasQuery && (
        <div className="flex min-w-[3.75rem] items-center justify-end px-1 text-[11.5px] tabular-nums">
          {invalidRegex ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help rounded bg-destructive/12 px-1.5 py-0.5 font-medium text-destructive">
                  正则无效
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-72 font-mono text-[11.5px]">
                {regexError || "正则表达式语法错误"}
              </TooltipContent>
            </Tooltip>
          ) : (
            <span
              className={cn("font-mono whitespace-nowrap", noResults ? "text-caution" : "text-muted-foreground")}
              aria-live="polite"
            >
              {countText}
            </span>
          )}
        </div>
      )}

      <span className="mx-0.5 h-4 w-px shrink-0 bg-border/80" aria-hidden />

      <div className="flex items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="上一个匹配项"
              disabled={matchCount === 0}
              onClick={() => onStep(-1)}
              className={ACTION_BTN}
            >
              <ChevronUp className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">上一个匹配项 ({shortcuts.prev})</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="下一个匹配项"
              disabled={matchCount === 0}
              onClick={() => onStep(1)}
              className={ACTION_BTN}
            >
              <ChevronDown className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">下一个匹配项 ({shortcuts.next})</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label="关闭" onClick={onClose} className={ACTION_BTN}>
              <X className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">关闭 ({shortcuts.close})</TooltipContent>
        </Tooltip>
      </div>
    </search>
  );
}

const MARKER_CLASS = {
  addition: "bg-git-add/60 hover:bg-git-add",
  deletion: "bg-git-del/60 hover:bg-git-del",
  modified: "bg-git-mod/65 hover:bg-git-mod",
  comment: "bg-signal hover:bg-signal",
} as const;

/**
 * Overview ruler on the right edge of code/diff viewers: renders bucketed change
 * & comment markers alongside find match ticks (matching VS Code & WebStorm's
 * scrollbar annotations) and jumps directly on click.
 */
export function FindOverviewRuler({ ticks, onJump, markers, onJumpRow }: FindOverviewRulerProps) {
  const hasMarkers = !!markers && markers.length > 0;
  if (ticks.length === 0 && !hasMarkers) return null;
  return (
    <div
      data-find-overview=""
      aria-hidden
      className="pointer-events-none absolute top-1 right-0.5 bottom-1 z-20 w-2.5 select-none"
    >
      {hasMarkers &&
        markers.map((m) =>
          m.kind === "comment" ? (
            <button
              key={`c-${m.rowIndex}-${m.topPct.toFixed(2)}`}
              type="button"
              tabIndex={-1}
              onClick={() => onJumpRow?.(m.rowIndex)}
              style={{ top: `${m.topPct}%` }}
              className={cn(
                "pointer-events-auto absolute right-0.5 z-[5] size-1.5 -translate-y-1/2 cursor-pointer rounded-full transition-transform hover:scale-125",
                MARKER_CLASS.comment,
              )}
            />
          ) : (
            <button
              key={`m-${m.kind}-${m.rowIndex}-${m.topPct.toFixed(2)}`}
              type="button"
              tabIndex={-1}
              onClick={() => onJumpRow?.(m.rowIndex)}
              style={{
                top: `${m.topPct}%`,
                height: `max(3px, ${m.heightPct.toFixed(2)}%)`,
              }}
              className={cn(
                "pointer-events-auto absolute right-0 w-1.5 cursor-pointer rounded-[1px] transition-colors",
                MARKER_CLASS[m.kind],
              )}
            />
          ),
        )}
      {ticks.map((t) => (
        <button
          key={`${t.matchIndex}-${t.topPct.toFixed(2)}`}
          type="button"
          tabIndex={-1}
          onClick={() => onJump(t.matchIndex)}
          style={{ top: `${t.topPct}%` }}
          className={cn(
            "pointer-events-auto absolute right-0 left-0 -translate-y-1/2 cursor-pointer rounded-[1px] transition-opacity",
            t.active ? "z-10 h-[3px] bg-caution opacity-100" : "z-[8] h-[2px] bg-caution/70 hover:bg-caution",
          )}
        />
      ))}
    </div>
  );
}

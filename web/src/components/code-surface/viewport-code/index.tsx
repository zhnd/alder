"use client";

import { Plus } from "lucide-react";

import { cn } from "@/lib/utils";

import { FindBar } from "../find-bar";
import { SyntaxLine } from "../syntax-line";
import type { ViewportCodeProps } from "./types";
import { useService } from "./use-service";

export type { GutterDiffKind, LineSelection, ViewportCodeHandle, ViewportCodeProps } from "./types";

/**
 * Virtualized Light-DOM viewport code view backed by `@pierre/highlights`
 * `LiveTokenizer` flat token arrays. Only the visible ~50 lines are decoded
 * and rendered, keeping memory O(viewport) even on huge files.
 */
export function ViewportCode(props: ViewportCodeProps) {
  const { className, renderAnnotation } = props;
  const {
    setScroller,
    totalSize,
    rows,
    digits,
    lineHeight,
    wrap,
    contentMinWidth,
    measureRow,
    selectLine,
    onCommentClick,
    onCodeAreaClick,
    onLineEnter,
    onLineLeave,
    enableGutterUtility,
    findOpen,
    findFocusSeq,
    findOptions,
    matchCount,
    activeMatchIdx,
    invalidRegex,
    truncated,
    onFindChange,
    onFindStep,
    onFindClose,
  } = useService(props);

  return (
    <div className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", className)}>
      <FindBar
        open={findOpen}
        options={findOptions}
        matchCount={matchCount}
        activeIndex={activeMatchIdx}
        invalidRegex={invalidRegex}
        truncated={truncated}
        onChange={onFindChange}
        onStep={onFindStep}
        onClose={onFindClose}
        focusSeq={findFocusSeq}
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer leave clears hovered inline blame label */}
      <div
        ref={setScroller}
        tabIndex={-1}
        onMouseLeave={onLineLeave}
        className="alder-code-surface min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:outline-none"
      >
        <div
          className="relative py-2"
          style={{
            height: `${Math.max(totalSize, lineHeight) + 16}px`,
            minWidth: contentMinWidth,
            width: wrap ? "100%" : undefined,
          }}
        >
          {rows.length === 0 && (
            /* biome-ignore lint/a11y/useKeyWithClickEvents: clicking empty file canvas activates CodeEditor at line 1 */
            /* biome-ignore lint/a11y/noStaticElementInteractions: empty-file click target */
            <div
              data-line={1}
              onClick={(e) => onCodeAreaClick(1, e)}
              className="flex items-center px-4 text-muted-foreground/50 select-none"
              style={{ height: `${lineHeight}px` }}
            >
              <span className="pr-4 tabular-nums">1</span>
            </div>
          )}
          {rows.map((row) => (
            <div
              key={row.key}
              ref={measureRow}
              data-index={row.index}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${row.start + 8}px)` }}
            >
              <div
                className="alder-code-row group/row flex items-stretch"
                data-selected={row.selected ? "true" : undefined}
                style={{ minHeight: `${lineHeight}px` }}
              >
                <div
                  data-column-number={row.lineNumber}
                  data-gutter-diff={row.gutterDiff}
                  className="flex shrink-0 items-start justify-end pr-3 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                  style={{ minWidth: `calc(${digits}ch + ${enableGutterUtility ? "2.4rem" : "1.5rem"})` }}
                >
                  <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                    {enableGutterUtility && (
                      <button
                        type="button"
                        aria-label={`在第 ${row.lineNumber} 行添加评论`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommentClick(row.lineNumber);
                        }}
                        className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                      >
                        <Plus className="size-3 stroke-[2.5]" />
                      </button>
                    )}
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => selectLine(row.lineNumber, e.shiftKey)}
                      className="cursor-pointer hover:text-foreground"
                    >
                      {row.lineNumber}
                    </button>
                  </span>
                </div>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: clicking code activates CodeEditor or handles Cmd/Alt+click token jump */}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: code line container delegates token clicks and click-to-edit */}
                <div
                  data-line={row.lineNumber}
                  onMouseEnter={(e) => onLineEnter?.({ lineNumber: row.lineNumber, lineElement: e.currentTarget })}
                  onClick={(e) => onCodeAreaClick(row.lineNumber, e)}
                  className={cn(
                    "min-w-0 flex-1 pr-5 pl-2",
                    wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre",
                  )}
                >
                  <SyntaxLine
                    text={row.text}
                    runs={row.runs}
                    searchMarks={row.searchMarks}
                    currentSearch={row.currentSearch}
                  />
                </div>
              </div>
              {row.hasAnnotation && renderAnnotation && (
                <div data-line-annotation={row.lineNumber} className="my-1 mr-4 ml-14">
                  {renderAnnotation(row.lineNumber)}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

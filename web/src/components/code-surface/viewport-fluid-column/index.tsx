"use client";

import { Plus } from "lucide-react";

import { cn } from "@/lib/utils";

import { FindBar } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { SyntaxLine } from "../syntax-line";
import type { ViewportFluidColumnProps } from "./types";
import { useService } from "./use-service";

export type { FluidRuler, ViewportFluidColumnHandle, ViewportFluidColumnProps } from "./types";

const SIGN = { addition: "+", deletion: "−", modified: "~", context: "" } as const;

/**
 * One side of the Fluid diff layout: a folded, syntax-highlighted Light-DOM
 * column exposing an exact O(1) virtualizer ruler for `FluidLinks`.
 */
export function ViewportFluidColumn(props: ViewportFluidColumnProps) {
  const { className, renderAnnotation } = props;
  const {
    setScroller,
    totalSize,
    visibleRows,
    digits,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth,
    measureRow,
    onExpandHunk,
    selectLine,
    onCommentClick,
    onCodeClick,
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

  const gutterExtra = enableGutterUtility ? "2.4rem" : "1.4rem";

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
      <div
        ref={setScroller}
        tabIndex={-1}
        className="alder-code-surface min-h-0 min-w-0 flex-1 overflow-auto outline-none [overflow-anchor:none] focus-visible:outline-none"
      >
        <div
          className="relative py-1"
          style={{
            height: `${totalSize + 8}px`,
            minWidth: contentMinWidth,
            width: wrap ? "100%" : undefined,
          }}
        >
          {visibleRows.map((item) => {
            if (item.type === "separator") {
              return (
                <div
                  key={item.key}
                  ref={measureRow}
                  data-index={item.index}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${item.start + 4}px)` }}
                >
                  <SeparatorBar row={item.row} onExpand={onExpandHunk} />
                </div>
              );
            }
            return (
              <div
                key={item.key}
                ref={measureRow}
                data-index={item.index}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${item.start + 4}px)` }}
              >
                <div
                  className="alder-code-row alder-diff-cell group/row flex items-stretch"
                  data-diff-kind={item.kind}
                  data-indicator={diffIndicators}
                  data-selected={item.selected ? "true" : undefined}
                  style={{ minHeight: `${lineHeight}px` }}
                >
                  <div
                    data-column-number={item.lineNumber}
                    className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                    style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
                  >
                    <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                      {enableGutterUtility && (
                        <button
                          type="button"
                          aria-label={`在第 ${item.lineNumber} 行添加评论`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onCommentClick(item.lineNumber);
                          }}
                          className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                        >
                          <Plus className="size-3 stroke-[2.5]" />
                        </button>
                      )}
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={(e) => selectLine(item.lineNumber, e.shiftKey)}
                        className="cursor-pointer hover:text-foreground"
                      >
                        {item.lineNumber}
                      </button>
                      {diffIndicators === "classic" && (
                        <span
                          aria-hidden
                          className={cn(
                            "ml-1 w-3 text-center font-mono",
                            item.kind === "addition" && "text-git-add",
                            item.kind === "deletion" && "text-git-del",
                            item.kind === "modified" && "text-git-mod",
                          )}
                        >
                          {SIGN[item.kind]}
                        </span>
                      )}
                    </span>
                  </div>
                  {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegates Cmd/Alt+click token jump */}
                  {/* biome-ignore lint/a11y/noStaticElementInteractions: code line container */}
                  <div
                    data-line={item.lineNumber}
                    onClick={(e) => onCodeClick(item.lineNumber, e)}
                    className={cn(
                      "min-w-0 flex-1 pr-5 pl-2",
                      wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre",
                    )}
                  >
                    <SyntaxLine
                      text={item.text}
                      runs={item.runs}
                      searchMarks={item.searchMarks}
                      currentSearch={item.currentSearch}
                    />
                  </div>
                </div>
                {item.annotations.length > 0 && renderAnnotation && (
                  <div className="my-1 mr-4 ml-12 space-y-1">
                    {item.annotations.map((entry) => (
                      <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

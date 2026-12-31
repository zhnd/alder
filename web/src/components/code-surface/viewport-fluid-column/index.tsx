"use client";

import type { DiffLineAnnotation } from "@pierre/diffs";
import { memo, type ReactNode } from "react";

import type { SpanRange } from "@/lib/syntax";
import { cn } from "@/lib/utils";

import { FindBar, FindOverviewRuler } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { SyntaxLine } from "../syntax-line";
import type { ViewportFluidColumnProps } from "./types";
import { useService } from "./use-service";

export type { FluidRuler, ViewportFluidColumnHandle, ViewportFluidColumnProps } from "./types";

const SIGN = { addition: "+", deletion: "−", modified: "~", context: "" } as const;

type FluidLineRowProps = {
  index: number;
  start: number;
  lineNumber: number;
  kind: "addition" | "deletion" | "modified" | "context";
  text: string;
  runs: readonly number[];
  searchMarks?: readonly SpanRange[];
  currentSearch: SpanRange | null;
  selected: boolean;
  annotations: readonly { key: string; annotation: DiffLineAnnotation }[];
  digits: number;
  gutterExtra: string;
  lineHeight: number;
  wrap: boolean;
  diffIndicators: "bars" | "classic" | "none";
  enableGutterUtility: boolean;
  flowMode: boolean;
  fixedHeight: boolean;
  measureRow?: (el: HTMLElement | null) => void;
  renderAnnotation?: (annotation: DiffLineAnnotation) => ReactNode;
};

const FluidLineRow = memo(function FluidLineRow({
  index,
  start,
  lineNumber,
  kind,
  text,
  runs,
  searchMarks,
  currentSearch,
  selected,
  annotations,
  digits,
  gutterExtra,
  lineHeight,
  wrap,
  diffIndicators,
  enableGutterUtility,
  flowMode,
  fixedHeight,
  measureRow,
  renderAnnotation,
}: FluidLineRowProps) {
  const rowContent = (
    <div
      className="alder-code-row alder-diff-cell group/row flex items-stretch"
      data-row-index={flowMode && annotations.length === 0 ? index : undefined}
      data-diff-kind={kind}
      data-indicator={diffIndicators}
      data-selected={selected ? "true" : undefined}
      style={fixedHeight ? { height: `${lineHeight}px` } : { minHeight: `${lineHeight}px` }}
    >
      <div
        data-column-number={lineNumber}
        className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
        style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
      >
        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
          {enableGutterUtility && (
            <button
              type="button"
              data-comment-line={lineNumber}
              aria-label={`在第 ${lineNumber} 行添加评论`}
              className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-[13px] leading-none font-semibold text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
            >
              +
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            data-select-line={lineNumber}
            className="cursor-pointer hover:text-foreground"
          >
            {lineNumber}
          </button>
          {diffIndicators === "classic" && (
            <span
              aria-hidden
              className={cn(
                "ml-1 w-3 text-center font-mono",
                kind === "addition" && "text-git-add",
                kind === "deletion" && "text-git-del",
                kind === "modified" && "text-git-mod",
              )}
            >
              {SIGN[kind]}
            </span>
          )}
        </span>
      </div>
      <div
        data-line={lineNumber}
        className={cn("min-w-0 flex-1 pr-5 pl-2", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
      >
        <SyntaxLine text={text} runs={runs} searchMarks={searchMarks} currentSearch={currentSearch} />
      </div>
    </div>
  );

  const annotationEl = annotations.length > 0 && renderAnnotation && (
    <div className="my-1 mr-4 ml-12 space-y-1">
      {annotations.map((entry) => (
        <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
      ))}
    </div>
  );

  if (flowMode) {
    if (!annotationEl) return rowContent;
    return (
      <div data-row-index={index}>
        {rowContent}
        {annotationEl}
      </div>
    );
  }

  return (
    <div ref={measureRow} data-index={index} className="absolute inset-x-0" style={{ top: `${start + 4}px` }}>
      {rowContent}
      {annotationEl}
    </div>
  );
});

/**
 * One side of the Fluid diff layout: a folded, syntax-highlighted Light-DOM
 * column backed by quantized block windowing (direct normal flow <= 1,500 rows)
 * and exposing an exact O(1) pixel ruler for `FluidLinks`.
 */
export function ViewportFluidColumn(props: ViewportFluidColumnProps) {
  const { className, renderAnnotation } = props;
  const {
    setScroller,
    listRef,
    totalSize,
    directMode,
    flowMode,
    fixedHeightRows,
    blockOffsetY,
    visibleRows,
    digits,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth,
    measureRow,
    onExpandHunk,
    onContainerClick,
    enableGutterUtility,
    findOpen,
    findFocusSeq,
    findOptions,
    findHistory,
    findHasSelection,
    findInSelection,
    matchCount,
    activeMatchIdx,
    invalidRegex,
    regexError,
    truncated,
    overviewTicks,
    onFindChange,
    onFindCommitHistory,
    onFindToggleInSelection,
    onFindStep,
    onFindJump,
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
        regexError={regexError}
        truncated={truncated}
        hasSelection={findHasSelection}
        inSelection={findInSelection}
        onToggleInSelection={onFindToggleInSelection}
        history={findHistory}
        onCommitHistory={onFindCommitHistory}
        onChange={onFindChange}
        onStep={onFindStep}
        onClose={onFindClose}
        focusSeq={findFocusSeq}
      />
      <FindOverviewRuler ticks={overviewTicks} onJump={onFindJump} />
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegated click handler for comment button, line selection, and Cmd+click navigation */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: delegated fluid code column container */}
      <div
        ref={setScroller}
        tabIndex={-1}
        onClick={onContainerClick}
        className="alder-code-surface min-h-0 min-w-0 flex-1 overflow-auto outline-none [overflow-anchor:none] focus-visible:outline-none"
      >
        <div
          className="relative py-1"
          style={{
            height: directMode ? undefined : `${totalSize + 8}px`,
            minWidth: contentMinWidth,
            width: wrap ? "100%" : undefined,
          }}
        >
          <div ref={listRef} style={flowMode && blockOffsetY > 0 ? { paddingTop: `${blockOffsetY}px` } : undefined}>
            {visibleRows.map((item) => {
              if (item.type === "separator") {
                return (
                  <div
                    key={item.key}
                    ref={flowMode ? undefined : measureRow}
                    data-index={item.index}
                    data-row-index={flowMode ? item.index : undefined}
                    className={flowMode ? undefined : "absolute inset-x-0"}
                    style={flowMode ? undefined : { top: `${item.start + 4}px` }}
                  >
                    <SeparatorBar row={item.row} onExpand={onExpandHunk} />
                  </div>
                );
              }
              return (
                <FluidLineRow
                  key={item.key}
                  index={item.index}
                  start={item.start}
                  lineNumber={item.lineNumber}
                  kind={item.kind}
                  text={item.text}
                  runs={item.runs}
                  searchMarks={item.searchMarks}
                  currentSearch={item.currentSearch}
                  selected={item.selected}
                  annotations={item.annotations}
                  digits={digits}
                  gutterExtra={gutterExtra}
                  lineHeight={lineHeight}
                  wrap={wrap}
                  diffIndicators={diffIndicators}
                  enableGutterUtility={enableGutterUtility}
                  flowMode={flowMode}
                  fixedHeight={fixedHeightRows}
                  measureRow={measureRow}
                  renderAnnotation={renderAnnotation}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

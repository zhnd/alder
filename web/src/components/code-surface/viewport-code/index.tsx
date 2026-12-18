"use client";

import { memo, type ReactNode } from "react";

import type { SpanRange } from "@/lib/syntax";
import { cn } from "@/lib/utils";

import { FindBar, FindOverviewRuler } from "../find-bar";
import { StickyLines } from "../sticky-lines";
import { SyntaxLine } from "../syntax-line";
import { DIRECT_CHUNK_SIZE } from "../use-block-window";
import { computeGutterWidth } from "./libs";
import type { GutterDiffKind, ViewportCodeProps } from "./types";
import { useService } from "./use-service";

export { computeGutterWidth } from "./libs";
export type { GutterDiffKind, LineSelection, ViewportCodeHandle, ViewportCodeProps } from "./types";

type CodeRowProps = {
  index: number;
  start: number;
  lineNumber: number;
  text: string;
  runs: readonly number[];
  selected: boolean;
  gutterDiff?: GutterDiffKind;
  searchMarks?: readonly SpanRange[];
  currentSearch: SpanRange | null;
  hasAnnotation: boolean;
  digits: number;
  lineHeight: number;
  wrap: boolean;
  enableGutterUtility: boolean;
  clickableGutterDiff: boolean;
  /** True in direct normal flow or quantized block mode (no absolute positioning). */
  flowMode: boolean;
  /** True when rows are guaranteed single-line fixed height (unwrapped, no annotations). */
  fixedHeight: boolean;
  measureRow?: (el: HTMLElement | null) => void;
  renderAnnotation?: (lineNumber: number) => ReactNode;
};

/**
 * Memoized single source line row with delegated event attributes (zero inline closures and
 * zero hidden SVGs per row), so overlapping rows skip React reconciliation completely on scroll.
 */
const CodeRow = memo(function CodeRow({
  index,
  start,
  lineNumber,
  text,
  runs,
  selected,
  gutterDiff,
  searchMarks,
  currentSearch,
  hasAnnotation,
  digits,
  lineHeight,
  wrap,
  enableGutterUtility,
  clickableGutterDiff,
  flowMode,
  fixedHeight,
  measureRow,
  renderAnnotation,
}: CodeRowProps) {
  const gutterWidth = computeGutterWidth(digits, enableGutterUtility);
  const rowContent = (
    <div
      className="alder-code-row group/row flex items-stretch"
      data-row-index={flowMode && !hasAnnotation ? index : undefined}
      data-selected={selected ? "true" : undefined}
      style={fixedHeight ? { height: `${lineHeight}px` } : { minHeight: `${lineHeight}px` }}
    >
      <div
        data-column-number={lineNumber}
        data-gutter-diff={gutterDiff}
        className="relative flex shrink-0 items-start justify-end pr-[12px] pl-[8px] text-right text-muted-foreground/60 select-none tabular-nums"
        style={{ width: gutterWidth, minWidth: gutterWidth }}
      >
        {gutterDiff && clickableGutterDiff && (
          <button
            type="button"
            tabIndex={-1}
            data-gutter-diff-line={lineNumber}
            aria-label={`查看第 ${lineNumber} 行的修改`}
            title="点击查看此处的改动对比"
            className="absolute inset-y-0 left-0 z-[2] w-[7px] cursor-pointer hover:bg-foreground/10"
          />
        )}
        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
          {enableGutterUtility && (
            <button
              type="button"
              data-comment-line={lineNumber}
              aria-label={`在第 ${lineNumber} 行添加评论`}
              className="mr-[4px] flex size-[16px] items-center justify-center rounded bg-signal text-[13px] leading-none font-semibold text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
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
        </span>
      </div>
      <div
        data-line={lineNumber}
        className={cn("min-w-0 flex-1 pr-[20px] pl-[8px]", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
      >
        <SyntaxLine text={text} runs={runs} searchMarks={searchMarks} currentSearch={currentSearch} />
      </div>
    </div>
  );

  const annotationEl = hasAnnotation && renderAnnotation && (
    <div data-line-annotation={lineNumber} className="my-1 mr-4 ml-14">
      {renderAnnotation(lineNumber)}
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
    <div ref={measureRow} data-index={index} className="absolute inset-x-0" style={{ top: `${start + 8}px` }}>
      {rowContent}
      {annotationEl}
    </div>
  );
});

/**
 * Light-DOM viewport code surface backed by synchronous `@pierre/highlights` Wasm
 * with direct normal-flow rendering (up to 4,000 lines in 50-line `content-visibility: auto` chunks,
 * including wrap & comments) and quantized block windowing for larger files.
 */
export function ViewportCode(props: ViewportCodeProps) {
  const { className, renderAnnotation } = props;
  const {
    setScroller,
    totalSize,
    directMode,
    fixedMode,
    fixedHeightRows,
    blockOffsetY,
    rows,
    digits,
    lineHeight,
    wrap,
    contentMinWidth,
    measureRow,
    onContainerClick,
    onContainerMouseOver,
    onContainerMouseLeave,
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
    overviewMarkers,
    onJumpOverviewRow,
    stickyScopes,
    onJumpStickyLine,
    hasGutterDiffClick,
    onFindChange,
    onFindCommitHistory,
    onFindToggleInSelection,
    onFindStep,
    onFindJump,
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
      <FindOverviewRuler
        ticks={overviewTicks}
        onJump={onFindJump}
        markers={overviewMarkers}
        onJumpRow={onJumpOverviewRow}
      />
      <StickyLines scopes={stickyScopes} digits={digits} lineHeight={lineHeight} onJump={onJumpStickyLine} />
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegated clicks activate inline edit, comments, line selection, or token navigation */}
      {/* biome-ignore lint/a11y/useKeyWithMouseEvents: pointer-only inline blame hover delegation */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: delegated code surface click and blame hover container */}
      <div
        ref={setScroller}
        tabIndex={-1}
        onClick={onContainerClick}
        onMouseOver={onContainerMouseOver}
        onMouseLeave={onContainerMouseLeave}
        className="alder-code-surface min-h-0 min-w-0 flex-1 overflow-auto outline-none [overflow-anchor:none] focus-visible:outline-none"
      >
        <div
          className="relative py-[8px]"
          style={{
            height: directMode ? undefined : `${Math.max(totalSize, lineHeight) + 16}px`,
            minWidth: contentMinWidth,
            width: wrap ? "100%" : undefined,
          }}
        >
          {rows.length === 0 && (
            <div
              data-line={1}
              className="flex items-center px-4 text-muted-foreground/50 select-none"
              style={{ height: `${lineHeight}px` }}
            >
              <span className="pr-4 tabular-nums">1</span>
            </div>
          )}
          {fixedMode ? (
            <div style={blockOffsetY > 0 ? { paddingTop: `${blockOffsetY}px` } : undefined}>
              {directMode && rows.length > DIRECT_CHUNK_SIZE * 2
                ? Array.from({ length: Math.ceil(rows.length / DIRECT_CHUNK_SIZE) }, (_, chunkIdx) => {
                    const start = chunkIdx * DIRECT_CHUNK_SIZE;
                    const slice = rows.slice(start, start + DIRECT_CHUNK_SIZE);
                    return (
                      <div key={slice[0]?.key ?? start} className={chunkIdx > 0 ? "alder-code-chunk" : undefined}>
                        {slice.map((row) => (
                          <CodeRow
                            key={row.key}
                            index={row.index}
                            start={row.start}
                            lineNumber={row.lineNumber}
                            text={row.text}
                            runs={row.runs}
                            selected={row.selected}
                            gutterDiff={row.gutterDiff}
                            searchMarks={row.searchMarks}
                            currentSearch={row.currentSearch}
                            hasAnnotation={row.hasAnnotation}
                            digits={digits}
                            lineHeight={lineHeight}
                            wrap={wrap}
                            enableGutterUtility={enableGutterUtility}
                            clickableGutterDiff={hasGutterDiffClick}
                            flowMode
                            fixedHeight={fixedHeightRows}
                            renderAnnotation={renderAnnotation}
                          />
                        ))}
                      </div>
                    );
                  })
                : rows.map((row) => (
                    <CodeRow
                      key={row.key}
                      index={row.index}
                      start={row.start}
                      lineNumber={row.lineNumber}
                      text={row.text}
                      runs={row.runs}
                      selected={row.selected}
                      gutterDiff={row.gutterDiff}
                      searchMarks={row.searchMarks}
                      currentSearch={row.currentSearch}
                      hasAnnotation={row.hasAnnotation}
                      digits={digits}
                      lineHeight={lineHeight}
                      wrap={wrap}
                      enableGutterUtility={enableGutterUtility}
                      clickableGutterDiff={hasGutterDiffClick}
                      flowMode
                      fixedHeight={fixedHeightRows}
                      renderAnnotation={renderAnnotation}
                    />
                  ))}
            </div>
          ) : (
            rows.map((row) => (
              <CodeRow
                key={row.key}
                index={row.index}
                start={row.start}
                lineNumber={row.lineNumber}
                text={row.text}
                runs={row.runs}
                selected={row.selected}
                gutterDiff={row.gutterDiff}
                searchMarks={row.searchMarks}
                currentSearch={row.currentSearch}
                hasAnnotation={row.hasAnnotation}
                digits={digits}
                lineHeight={lineHeight}
                wrap={wrap}
                enableGutterUtility={enableGutterUtility}
                clickableGutterDiff={hasGutterDiffClick}
                flowMode={false}
                fixedHeight={false}
                measureRow={measureRow}
                renderAnnotation={renderAnnotation}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import type { DiffLineAnnotation } from "@pierre/diffs";
import { memo, type ReactNode } from "react";

import type { SpanRange } from "@/lib/syntax";
import { cn } from "@/lib/utils";

import { FindBar, FindOverviewRuler } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { StickyLines } from "../sticky-lines";
import { SyntaxLine } from "../syntax-line";
import { DIRECT_CHUNK_SIZE } from "../use-block-window";
import type { DiffSide, ViewportDiffProps } from "./types";
import { useService } from "./use-service";

export { applyHunkExpansion, buildDiffRows, buildFluidColumnRows, findRowForLine, joinDiffLines } from "./libs";
export type {
  DiffDisplayRow,
  DiffLineSelection,
  DiffSide,
  FluidDisplayRow,
  HunkExpansion,
  SeparatorRow,
  ViewportDiffHandle,
  ViewportDiffProps,
} from "./types";

const SIGN = { addition: "+", deletion: "−", context: "" } as const;
const EMPTY_RUNS: readonly number[] = Object.freeze([]);
const LINE_TYPE = {
  addition: "change-addition",
  deletion: "change-deletion",
  context: "context",
} as const;

type AnnotationEntry = { key: string; annotation: DiffLineAnnotation };

type UnifiedDiffRowProps = {
  index: number;
  start: number;
  kind: "addition" | "deletion" | "context";
  oldLine: number | null;
  newLine: number | null;
  side: DiffSide;
  text: string;
  runs: readonly number[];
  diffMarks?: readonly SpanRange[];
  diffKind: "deletion" | "addition";
  searchMarks?: readonly SpanRange[];
  currentSearch: SpanRange | null;
  selected: boolean;
  annotations: readonly AnnotationEntry[];
  digits: number;
  lineHeight: number;
  wrap: boolean;
  diffIndicators: "bars" | "classic" | "none";
  enableGutterUtility: boolean;
  flowMode: boolean;
  fixedHeight: boolean;
  measureRow?: (el: HTMLElement | null) => void;
  renderAnnotation?: (annotation: DiffLineAnnotation) => ReactNode;
};

/**
 * Memoized unified diff row with delegated container click attributes (zero inline closures),
 * so unchanged rows skip React reconciliation completely on selection, find, or scroll updates.
 */
const UnifiedDiffRow = memo(function UnifiedDiffRow({
  index,
  start,
  kind,
  oldLine,
  newLine,
  side,
  text,
  runs,
  diffMarks,
  diffKind,
  searchMarks,
  currentSearch,
  selected,
  annotations,
  digits,
  lineHeight,
  wrap,
  diffIndicators,
  enableGutterUtility,
  flowMode,
  fixedHeight,
  measureRow,
  renderAnnotation,
}: UnifiedDiffRowProps) {
  const targetLine = side === "deletions" ? oldLine : newLine;
  return (
    <div
      ref={flowMode ? undefined : measureRow}
      data-index={index}
      data-row-index={flowMode ? index : undefined}
      className={flowMode ? undefined : "absolute inset-x-0"}
      style={flowMode ? undefined : { top: `${start + 4}px` }}
    >
      <div
        className="alder-code-row alder-diff-cell group/row flex items-stretch"
        data-diff-kind={kind}
        data-indicator={diffIndicators}
        data-selected={selected ? "true" : undefined}
        style={fixedHeight ? { height: `${lineHeight}px` } : { minHeight: `${lineHeight}px` }}
      >
        <div
          data-column-number={targetLine ?? undefined}
          className="flex shrink-0 items-start pr-2 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
        >
          <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
            {enableGutterUtility && targetLine !== null && (
              <button
                type="button"
                data-comment-line={targetLine}
                data-comment-side={side}
                aria-label={`在第 ${targetLine} 行添加评论`}
                className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-[13px] leading-none font-semibold text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
              >
                +
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              disabled={oldLine === null}
              data-select-line={oldLine ?? undefined}
              data-select-side="deletions"
              className="cursor-pointer pr-2 hover:text-foreground disabled:cursor-default"
              style={{ minWidth: `calc(${digits}ch + 0.5rem)` }}
            >
              {oldLine ?? ""}
            </button>
            <button
              type="button"
              tabIndex={-1}
              disabled={newLine === null}
              data-select-line={newLine ?? undefined}
              data-select-side="additions"
              className="cursor-pointer pr-1 hover:text-foreground disabled:cursor-default"
              style={{ minWidth: `calc(${digits}ch + 0.5rem)` }}
            >
              {newLine ?? ""}
            </button>
            {diffIndicators === "classic" && (
              <span
                aria-hidden
                className={cn(
                  "w-3.5 text-center font-mono",
                  kind === "addition" && "text-git-add",
                  kind === "deletion" && "text-git-del",
                )}
              >
                {SIGN[kind]}
              </span>
            )}
          </span>
        </div>
        <div
          data-line={targetLine ?? undefined}
          data-side={side}
          data-line-type={LINE_TYPE[kind]}
          className={cn("min-w-0 flex-1 pr-5 pl-2", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
        >
          <SyntaxLine
            text={text}
            runs={runs}
            diffMarks={diffMarks}
            diffKind={diffKind}
            searchMarks={searchMarks}
            currentSearch={currentSearch}
          />
        </div>
      </div>
      {annotations.length > 0 && renderAnnotation && (
        <div className="my-1 mr-4 ml-16 space-y-1">
          {annotations.map((entry) => (
            <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
          ))}
        </div>
      )}
    </div>
  );
});

type SplitDiffRowProps = {
  index: number;
  start: number;
  leftLineNumber: number | null;
  leftKind: "addition" | "deletion" | "context";
  leftText: string;
  leftRuns: readonly number[];
  leftDiffMarks?: readonly SpanRange[];
  leftSearchMarks?: readonly SpanRange[];
  leftCurrentSearch: SpanRange | null;
  leftSelected: boolean;
  rightLineNumber: number | null;
  rightKind: "addition" | "deletion" | "context";
  rightText: string;
  rightRuns: readonly number[];
  rightDiffMarks?: readonly SpanRange[];
  rightSearchMarks?: readonly SpanRange[];
  rightCurrentSearch: SpanRange | null;
  rightSelected: boolean;
  leftAnnotations: readonly AnnotationEntry[];
  rightAnnotations: readonly AnnotationEntry[];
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

/**
 * Memoized split diff row receiving flat primitive/cached props and zero inline closures,
 * so overlapping rows skip React reconciliation completely.
 */
const SplitDiffRow = memo(function SplitDiffRow({
  index,
  start,
  leftLineNumber,
  leftKind,
  leftText,
  leftRuns,
  leftDiffMarks,
  leftSearchMarks,
  leftCurrentSearch,
  leftSelected,
  rightLineNumber,
  rightKind,
  rightText,
  rightRuns,
  rightDiffMarks,
  rightSearchMarks,
  rightCurrentSearch,
  rightSelected,
  leftAnnotations,
  rightAnnotations,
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
}: SplitDiffRowProps) {
  const hasSplitAnnotations = (leftAnnotations.length > 0 || rightAnnotations.length > 0) && !!renderAnnotation;
  return (
    <div
      ref={flowMode ? undefined : measureRow}
      data-index={index}
      data-row-index={flowMode ? index : undefined}
      className={flowMode ? undefined : "absolute inset-x-0"}
      style={flowMode ? undefined : { top: `${start + 4}px` }}
    >
      <div
        className="grid grid-cols-2"
        style={fixedHeight ? { height: `${lineHeight}px` } : { minHeight: `${lineHeight}px` }}
      >
        {/* Left (deletions / old) cell */}
        {leftLineNumber !== null ? (
          <div
            className="alder-code-row alder-diff-cell group/left flex min-w-0 items-stretch border-r border-border/60"
            data-diff-kind={leftKind}
            data-indicator={diffIndicators}
            data-selected={leftSelected ? "true" : undefined}
          >
            <div
              data-column-number={leftLineNumber}
              className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
              style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
            >
              <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                {enableGutterUtility && (
                  <button
                    type="button"
                    data-comment-line={leftLineNumber}
                    data-comment-side="deletions"
                    aria-label={`在旧代码第 ${leftLineNumber} 行添加评论`}
                    className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-[13px] leading-none font-semibold text-signal-strong-foreground opacity-0 group-hover/left:opacity-100 focus-visible:opacity-100"
                  >
                    +
                  </button>
                )}
                <button
                  type="button"
                  tabIndex={-1}
                  data-select-line={leftLineNumber}
                  data-select-side="deletions"
                  className="cursor-pointer hover:text-foreground"
                >
                  {leftLineNumber}
                </button>
                {diffIndicators === "classic" && (
                  <span
                    aria-hidden
                    className={cn("ml-1 w-3 text-center font-mono", leftKind === "deletion" && "text-git-del")}
                  >
                    {SIGN[leftKind]}
                  </span>
                )}
              </span>
            </div>
            <div
              data-line={leftLineNumber}
              data-side="deletions"
              data-split-side="deletions"
              data-line-type={LINE_TYPE[leftKind]}
              className={cn("min-w-0 flex-1 pr-3 pl-2", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
            >
              <SyntaxLine
                text={leftText}
                runs={leftRuns}
                diffMarks={leftDiffMarks}
                diffKind="deletion"
                searchMarks={leftSearchMarks}
                currentSearch={leftCurrentSearch}
              />
            </div>
          </div>
        ) : (
          <div className="alder-diff-empty border-r border-border/60" aria-hidden />
        )}

        {/* Right (additions / new) cell */}
        {rightLineNumber !== null ? (
          <div
            className="alder-code-row alder-diff-cell group/right flex min-w-0 items-stretch"
            data-diff-kind={rightKind}
            data-indicator={diffIndicators}
            data-selected={rightSelected ? "true" : undefined}
          >
            <div
              data-column-number={rightLineNumber}
              className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
              style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
            >
              <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                {enableGutterUtility && (
                  <button
                    type="button"
                    data-comment-line={rightLineNumber}
                    data-comment-side="additions"
                    aria-label={`在新代码第 ${rightLineNumber} 行添加评论`}
                    className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-[13px] leading-none font-semibold text-signal-strong-foreground opacity-0 group-hover/right:opacity-100 focus-visible:opacity-100"
                  >
                    +
                  </button>
                )}
                <button
                  type="button"
                  tabIndex={-1}
                  data-select-line={rightLineNumber}
                  data-select-side="additions"
                  className="cursor-pointer hover:text-foreground"
                >
                  {rightLineNumber}
                </button>
                {diffIndicators === "classic" && (
                  <span
                    aria-hidden
                    className={cn("ml-1 w-3 text-center font-mono", rightKind === "addition" && "text-git-add")}
                  >
                    {SIGN[rightKind]}
                  </span>
                )}
              </span>
            </div>
            <div
              data-line={rightLineNumber}
              data-side="additions"
              data-split-side="additions"
              data-line-type={LINE_TYPE[rightKind]}
              className={cn("min-w-0 flex-1 pr-4 pl-2", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
            >
              <SyntaxLine
                text={rightText}
                runs={rightRuns}
                diffMarks={rightDiffMarks}
                diffKind="addition"
                searchMarks={rightSearchMarks}
                currentSearch={rightCurrentSearch}
              />
            </div>
          </div>
        ) : (
          <div className="alder-diff-empty" aria-hidden />
        )}
      </div>

      {hasSplitAnnotations && (
        <div className="grid grid-cols-2 border-y border-border/50 bg-code-bg/95">
          <div className="min-w-0 border-r border-border/60 px-4 py-1">
            {leftAnnotations.map((entry) => (
              <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
            ))}
          </div>
          <div className="min-w-0 px-4 py-1">
            {rightAnnotations.map((entry) => (
              <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

/**
 * Light-DOM split / unified diff viewer backed by synchronous `@pierre/highlights` Wasm.
 * Renders up to 4,000 rows directly in normal flow (50-row `content-visibility: auto` chunks),
 * with memoized rows and container event delegation for zero-flicker scrolling.
 */
export function ViewportDiff(props: ViewportDiffProps) {
  const { className, renderAnnotation } = props;
  const {
    setScroller,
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
    expandHunk,
    hydrating,
    selectSide,
    onContainerClick,
    onContainerMouseDown,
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
    onFindChange,
    onFindCommitHistory,
    onFindToggleInSelection,
    onFindStep,
    onFindJump,
    onFindClose,
  } = useService(props);

  const gutterExtra = enableGutterUtility ? "2.4rem" : "1.4rem";

  const renderRow = (item: (typeof visibleRows)[number]) => {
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
          <SeparatorBar row={item.row} hydrating={hydrating} onExpand={expandHunk} />
        </div>
      );
    }

    if (item.type === "unified") {
      return (
        <UnifiedDiffRow
          key={item.key}
          index={item.index}
          start={item.start}
          kind={item.kind}
          oldLine={item.oldLine}
          newLine={item.newLine}
          side={item.side}
          text={item.text}
          runs={item.runs}
          diffMarks={item.diffMarks}
          diffKind={item.diffKind}
          searchMarks={item.searchMarks}
          currentSearch={item.currentSearch}
          selected={item.selected}
          annotations={item.annotations}
          digits={digits}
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
    }

    return (
      <SplitDiffRow
        key={item.key}
        index={item.index}
        start={item.start}
        leftLineNumber={item.left?.lineNumber ?? null}
        leftKind={item.left?.kind ?? "context"}
        leftText={item.left?.text ?? ""}
        leftRuns={item.left?.runs ?? EMPTY_RUNS}
        leftDiffMarks={item.left?.diffMarks}
        leftSearchMarks={item.left?.searchMarks}
        leftCurrentSearch={item.left?.currentSearch ?? null}
        leftSelected={item.left?.selected ?? false}
        rightLineNumber={item.right?.lineNumber ?? null}
        rightKind={item.right?.kind ?? "context"}
        rightText={item.right?.text ?? ""}
        rightRuns={item.right?.runs ?? EMPTY_RUNS}
        rightDiffMarks={item.right?.diffMarks}
        rightSearchMarks={item.right?.searchMarks}
        rightCurrentSearch={item.right?.currentSearch ?? null}
        rightSelected={item.right?.selected ?? false}
        leftAnnotations={item.leftAnnotations}
        rightAnnotations={item.rightAnnotations}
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
  };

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
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegated clicks handle comment button, line selection, and Cmd+click token jump */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: delegated diff scroll surface */}
      <div
        ref={setScroller}
        tabIndex={-1}
        onClick={onContainerClick}
        onMouseDown={onContainerMouseDown}
        data-select-side={selectSide ?? undefined}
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
          <div style={flowMode && blockOffsetY > 0 ? { paddingTop: `${blockOffsetY}px` } : undefined}>
            {directMode && visibleRows.length > DIRECT_CHUNK_SIZE * 2
              ? Array.from({ length: Math.ceil(visibleRows.length / DIRECT_CHUNK_SIZE) }, (_, chunkIdx) => {
                  const start = chunkIdx * DIRECT_CHUNK_SIZE;
                  const slice = visibleRows.slice(start, start + DIRECT_CHUNK_SIZE);
                  return (
                    <div key={slice[0]?.key ?? start} className={chunkIdx > 0 ? "alder-code-chunk" : undefined}>
                      {slice.map(renderRow)}
                    </div>
                  );
                })
              : visibleRows.map(renderRow)}
          </div>
        </div>
      </div>
    </div>
  );
}

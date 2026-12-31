"use client";

import { cn } from "@/lib/utils";

import { FindBar, FindOverviewRuler } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { StickyLines } from "../sticky-lines";
import { DIRECT_CHUNK_SIZE } from "../use-block-window";
import { SplitDiffRow } from "./split-row";
import type { ViewportDiffProps } from "./types";
import { UnifiedDiffRow } from "./unified-row";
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

const EMPTY_RUNS: readonly number[] = Object.freeze([]);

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

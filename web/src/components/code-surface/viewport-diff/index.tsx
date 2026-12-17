"use client";

import { Plus } from "lucide-react";

import { cn } from "@/lib/utils";

import { FindBar } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { SyntaxLine } from "../syntax-line";
import type { ViewportDiffProps } from "./types";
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
const LINE_TYPE = {
  addition: "change-addition",
  deletion: "change-deletion",
  context: "context",
} as const;

/**
 * Virtualized Light-DOM split / unified diff viewer backed by two paused
 * `@pierre/highlights` Wasm `LiveTokenizer` instances. Only visible rows are
 * tokenized, inline-diffed, and mounted.
 */
export function ViewportDiff(props: ViewportDiffProps) {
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
    expandHunk,
    hydrating,
    selectLine,
    selectSide,
    onCellMouseDown,
    onCommentClick,
    onCodeCellClick,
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
        data-select-side={selectSide ?? undefined}
        className="alder-code-surface min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:outline-none"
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
                  <SeparatorBar row={item.row} hydrating={hydrating} onExpand={expandHunk} />
                </div>
              );
            }

            if (item.type === "unified") {
              const targetLine = item.side === "deletions" ? item.oldLine : item.newLine;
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
                      data-column-number={targetLine ?? undefined}
                      className="flex shrink-0 items-start pr-2 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                    >
                      <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                        {enableGutterUtility && targetLine !== null && (
                          <button
                            type="button"
                            aria-label={`在第 ${targetLine} 行添加评论`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onCommentClick(targetLine, item.side);
                            }}
                            className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-signal-strong-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                          >
                            <Plus className="size-3 stroke-[2.5]" />
                          </button>
                        )}
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={item.oldLine === null}
                          onClick={(e) => item.oldLine !== null && selectLine(item.oldLine, "deletions", e.shiftKey)}
                          className="cursor-pointer pr-2 hover:text-foreground disabled:cursor-default"
                          style={{ minWidth: `calc(${digits}ch + 0.5rem)` }}
                        >
                          {item.oldLine ?? ""}
                        </button>
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={item.newLine === null}
                          onClick={(e) => item.newLine !== null && selectLine(item.newLine, "additions", e.shiftKey)}
                          className="cursor-pointer pr-1 hover:text-foreground disabled:cursor-default"
                          style={{ minWidth: `calc(${digits}ch + 0.5rem)` }}
                        >
                          {item.newLine ?? ""}
                        </button>
                        {diffIndicators === "classic" && (
                          <span
                            aria-hidden
                            className={cn(
                              "w-3.5 text-center font-mono",
                              item.kind === "addition" && "text-git-add",
                              item.kind === "deletion" && "text-git-del",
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
                      data-line={targetLine ?? undefined}
                      data-side={item.side}
                      data-line-type={LINE_TYPE[item.kind]}
                      onClick={(e) => targetLine !== null && onCodeCellClick(targetLine, item.side, e)}
                      className={cn(
                        "min-w-0 flex-1 pr-5 pl-2",
                        wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre",
                      )}
                    >
                      <SyntaxLine
                        text={item.text}
                        runs={item.runs}
                        diffMarks={item.diffMarks}
                        diffKind={item.diffKind}
                        searchMarks={item.searchMarks}
                        currentSearch={item.currentSearch}
                      />
                    </div>
                  </div>
                  {item.annotations.length > 0 && renderAnnotation && (
                    <div className="my-1 mr-4 ml-16 space-y-1">
                      {item.annotations.map((entry) => (
                        <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            // Split row
            const hasSplitAnnotations =
              (item.leftAnnotations.length > 0 || item.rightAnnotations.length > 0) && !!renderAnnotation;
            return (
              <div
                key={item.key}
                ref={measureRow}
                data-index={item.index}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${item.start + 4}px)` }}
              >
                <div className="grid grid-cols-2" style={{ minHeight: `${lineHeight}px` }}>
                  {/* Left (deletions / old) cell */}
                  {item.left ? (
                    <div
                      className="alder-code-row alder-diff-cell group/left flex min-w-0 items-stretch border-r border-border/60"
                      data-diff-kind={item.left.kind}
                      data-indicator={diffIndicators}
                      data-selected={item.left.selected ? "true" : undefined}
                    >
                      <div
                        data-column-number={item.left.lineNumber}
                        className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                        style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
                      >
                        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                          {enableGutterUtility && (
                            <button
                              type="button"
                              aria-label={`在旧代码第 ${item.left.lineNumber} 行添加评论`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (item.left) onCommentClick(item.left.lineNumber, "deletions");
                              }}
                              className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-signal-strong-foreground opacity-0 group-hover/left:opacity-100 focus-visible:opacity-100"
                            >
                              <Plus className="size-3 stroke-[2.5]" />
                            </button>
                          )}
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={(e) => item.left && selectLine(item.left.lineNumber, "deletions", e.shiftKey)}
                            className="cursor-pointer hover:text-foreground"
                          >
                            {item.left.lineNumber}
                          </button>
                          {diffIndicators === "classic" && (
                            <span
                              aria-hidden
                              className={cn(
                                "ml-1 w-3 text-center font-mono",
                                item.left.kind === "deletion" && "text-git-del",
                              )}
                            >
                              {SIGN[item.left.kind]}
                            </span>
                          )}
                        </span>
                      </div>
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegates Cmd/Alt+click token jump */}
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: code cell container */}
                      <div
                        data-line={item.left.lineNumber}
                        data-side="deletions"
                        data-line-type={LINE_TYPE[item.left.kind]}
                        onMouseDown={() => onCellMouseDown("deletions")}
                        onClick={(e) => item.left && onCodeCellClick(item.left.lineNumber, "deletions", e)}
                        className={cn(
                          "min-w-0 flex-1 pr-3 pl-2",
                          wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre",
                        )}
                      >
                        <SyntaxLine
                          text={item.left.text}
                          runs={item.left.runs}
                          diffMarks={item.left.diffMarks}
                          diffKind="deletion"
                          searchMarks={item.left.searchMarks}
                          currentSearch={item.left.currentSearch}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="alder-diff-empty border-r border-border/60" aria-hidden />
                  )}

                  {/* Right (additions / new) cell */}
                  {item.right ? (
                    <div
                      className="alder-code-row alder-diff-cell group/right flex min-w-0 items-stretch"
                      data-diff-kind={item.right.kind}
                      data-indicator={diffIndicators}
                      data-selected={item.right.selected ? "true" : undefined}
                    >
                      <div
                        data-column-number={item.right.lineNumber}
                        className="flex shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                        style={{ minWidth: `calc(${digits}ch + ${gutterExtra})` }}
                      >
                        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                          {enableGutterUtility && (
                            <button
                              type="button"
                              aria-label={`在新代码第 ${item.right.lineNumber} 行添加评论`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (item.right) onCommentClick(item.right.lineNumber, "additions");
                              }}
                              className="mr-1 flex size-4 items-center justify-center rounded bg-signal text-signal-strong-foreground opacity-0 group-hover/right:opacity-100 focus-visible:opacity-100"
                            >
                              <Plus className="size-3 stroke-[2.5]" />
                            </button>
                          )}
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={(e) => item.right && selectLine(item.right.lineNumber, "additions", e.shiftKey)}
                            className="cursor-pointer hover:text-foreground"
                          >
                            {item.right.lineNumber}
                          </button>
                          {diffIndicators === "classic" && (
                            <span
                              aria-hidden
                              className={cn(
                                "ml-1 w-3 text-center font-mono",
                                item.right.kind === "addition" && "text-git-add",
                              )}
                            >
                              {SIGN[item.right.kind]}
                            </span>
                          )}
                        </span>
                      </div>
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegates Cmd/Alt+click token jump */}
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: code cell container */}
                      <div
                        data-line={item.right.lineNumber}
                        data-side="additions"
                        data-line-type={LINE_TYPE[item.right.kind]}
                        onMouseDown={() => onCellMouseDown("additions")}
                        onClick={(e) => item.right && onCodeCellClick(item.right.lineNumber, "additions", e)}
                        className={cn(
                          "min-w-0 flex-1 pr-4 pl-2",
                          wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre",
                        )}
                      >
                        <SyntaxLine
                          text={item.right.text}
                          runs={item.right.runs}
                          diffMarks={item.right.diffMarks}
                          diffKind="addition"
                          searchMarks={item.right.searchMarks}
                          currentSearch={item.right.currentSearch}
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
                      {item.leftAnnotations.map((entry) => (
                        <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
                      ))}
                    </div>
                    <div className="min-w-0 px-4 py-1">
                      {item.rightAnnotations.map((entry) => (
                        <div key={entry.key}>{renderAnnotation(entry.annotation)}</div>
                      ))}
                    </div>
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

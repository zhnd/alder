import type { DiffLineAnnotation } from "@pierre/diffs";
import { memo, type ReactNode } from "react";

import type { SpanRange } from "@/lib/syntax";
import { cn } from "@/lib/utils";

import { SyntaxLine } from "../syntax-line";
import type { AnnotationEntry } from "./unified-row";

const SIGN = { addition: "+", deletion: "−", context: "" } as const;
const LINE_TYPE = {
  addition: "change-addition",
  deletion: "change-deletion",
  context: "context",
} as const;

export type SplitDiffRowProps = {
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
export const SplitDiffRow = memo(function SplitDiffRow({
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

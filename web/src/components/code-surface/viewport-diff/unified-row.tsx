import type { DiffLineAnnotation } from "@pierre/diffs";
import { memo, type ReactNode } from "react";

import type { SpanRange } from "@/lib/syntax";
import { cn } from "@/lib/utils";

import { SyntaxLine } from "../syntax-line";
import type { DiffSide } from "./types";

const SIGN = { addition: "+", deletion: "−", context: "" } as const;
const LINE_TYPE = {
  addition: "change-addition",
  deletion: "change-deletion",
  context: "context",
} as const;

export type AnnotationEntry = { key: string; annotation: DiffLineAnnotation };

export type UnifiedDiffRowProps = {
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
export const UnifiedDiffRow = memo(function UnifiedDiffRow({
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

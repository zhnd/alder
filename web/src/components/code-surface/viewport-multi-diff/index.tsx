"use client";

import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

import { FindBar, FindOverviewRuler } from "../find-bar";
import { SeparatorBar } from "../separator-bar";
import { SyntaxLine } from "../syntax-line";
import type { ViewportMultiDiffProps } from "./types";
import { useService } from "./use-service";

export type { ViewportMultiDiffHandle, ViewportMultiDiffProps } from "./types";

const SIGN = { addition: "+", deletion: "−", context: "" } as const;

/**
 * Single virtualized Light-DOM multi-file diff list (used by CommitView).
 * Keeps a bounded 6-file LRU of paused Wasm tokenizers so large multi-file
 * commits stay O(viewport) in both DOM nodes and heap memory.
 */
export function ViewportMultiDiff(props: ViewportMultiDiffProps) {
  const { className, header } = props;
  const {
    setScroller,
    directMode,
    totalSize,
    visibleRows,
    stickyFile,
    selectSide,
    onCellMouseDown,
    lineHeight,
    wrap,
    diffIndicators,
    contentMinWidth,
    measureRow,
    toggleFile,
    expandHunk,
    findOpen,
    findFocusSeq,
    findOptions,
    findHistory,
    matchCount,
    activeMatchIdx,
    invalidRegex,
    regexError,
    truncated,
    overviewTicks,
    onFindChange,
    onFindCommitHistory,
    onFindStep,
    onFindJump,
    onFindClose,
  } = useService(props);

  return (
    <div className={cn("relative flex h-full min-h-0 min-w-0 flex-1 flex-col", className)}>
      <FindBar
        open={findOpen}
        options={findOptions}
        matchCount={matchCount}
        activeIndex={activeMatchIdx}
        invalidRegex={invalidRegex}
        regexError={regexError}
        truncated={truncated}
        history={findHistory}
        onCommitHistory={onFindCommitHistory}
        onChange={onFindChange}
        onStep={onFindStep}
        onClose={onFindClose}
        focusSeq={findFocusSeq}
      />
      <FindOverviewRuler ticks={overviewTicks} onJump={onFindJump} />
      {stickyFile && (
        <button
          type="button"
          onClick={() => toggleFile(stickyFile.name)}
          className={cn(
            "z-20 flex h-9 w-full shrink-0 items-center gap-2 border-b border-border/70 bg-chrome/95 px-3 text-left text-[12.5px] hover:bg-chrome-hover",
            findOpen && "pr-[24rem]",
          )}
        >
          {stickyFile.collapsed ? (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 truncate font-mono text-foreground">
            {stickyFile.prevName && stickyFile.prevName !== stickyFile.name
              ? `${stickyFile.prevName} → ${stickyFile.name}`
              : stickyFile.name}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
            <span className="text-git-add">+{stickyFile.add}</span>
            <span className="text-git-del">−{stickyFile.del}</span>
          </span>
        </button>
      )}
      <div
        ref={setScroller}
        tabIndex={-1}
        data-select-side={selectSide ?? undefined}
        className="h-full min-h-0 min-w-0 flex-1 overflow-auto bg-code-bg outline-none [overflow-anchor:none] focus-visible:outline-none"
      >
        <div
          className="relative pb-4"
          style={{
            height: directMode ? undefined : `${totalSize + 16}px`,
            minWidth: contentMinWidth,
            width: wrap ? "100%" : undefined,
          }}
        >
          {visibleRows.map((item) => {
            if (item.type === "header") {
              return (
                <div
                  key={item.key}
                  ref={directMode ? undefined : measureRow}
                  data-index={item.index}
                  data-row-index={directMode ? item.index : undefined}
                  className={directMode ? "bg-island" : "absolute inset-x-0 bg-island"}
                  style={directMode ? undefined : { top: `${item.start}px` }}
                >
                  {header}
                </div>
              );
            }

            if (item.type === "file-header") {
              return (
                <div
                  key={item.key}
                  ref={directMode ? undefined : measureRow}
                  data-index={item.index}
                  data-row-index={directMode ? item.index : undefined}
                  className={directMode ? "sticky top-0 left-0 z-10" : "absolute inset-x-0"}
                  style={directMode ? undefined : { top: `${item.start}px` }}
                >
                  <button
                    type="button"
                    onClick={() => toggleFile(item.name)}
                    className={cn(
                      "flex h-9 w-full items-center gap-2 border-y border-border/70 bg-chrome/95 px-3 text-left text-[12.5px] hover:bg-chrome-hover",
                      directMode && findOpen && "pr-[24rem]",
                    )}
                  >
                    {item.collapsed ? (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 truncate font-mono text-foreground">
                      {item.prevName && item.prevName !== item.name ? `${item.prevName} → ${item.name}` : item.name}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
                      <span className="text-git-add">+{item.add}</span>
                      <span className="text-git-del">−{item.del}</span>
                    </span>
                  </button>
                </div>
              );
            }

            if (item.type === "separator") {
              return (
                <div
                  key={item.key}
                  ref={directMode ? undefined : measureRow}
                  data-index={item.index}
                  data-row-index={directMode ? item.index : undefined}
                  className={directMode ? undefined : "absolute inset-x-0"}
                  style={directMode ? undefined : { top: `${item.start}px` }}
                >
                  <SeparatorBar
                    row={item.row}
                    hydrating={item.hydrating}
                    onExpand={(gapIndex, dir) => expandHunk(item.fileIndex, gapIndex, dir)}
                  />
                </div>
              );
            }

            if (item.type === "unified") {
              return (
                <div
                  key={item.key}
                  ref={directMode ? undefined : measureRow}
                  data-index={item.index}
                  data-row-index={directMode ? item.index : undefined}
                  className={directMode ? "alder-code-surface" : "alder-code-surface absolute inset-x-0"}
                  style={directMode ? undefined : { top: `${item.start}px` }}
                >
                  <div
                    className="alder-code-row alder-diff-cell flex items-stretch"
                    data-diff-kind={item.kind}
                    data-indicator={diffIndicators}
                    style={{ minHeight: `${lineHeight}px` }}
                  >
                    <div
                      data-column-number={item.newLine ?? item.oldLine ?? undefined}
                      className="flex shrink-0 items-start pr-2 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                    >
                      <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                        <span className="min-w-[4ch] pr-2">{item.oldLine ?? ""}</span>
                        <span className="min-w-[4ch] pr-1">{item.newLine ?? ""}</span>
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
                    <div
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
                </div>
              );
            }

            // Split row
            return (
              <div
                key={item.key}
                ref={directMode ? undefined : measureRow}
                data-index={item.index}
                data-row-index={directMode ? item.index : undefined}
                className={directMode ? "alder-code-surface" : "alder-code-surface absolute inset-x-0"}
                style={directMode ? undefined : { top: `${item.start}px` }}
              >
                <div className="grid grid-cols-2" style={{ minHeight: `${lineHeight}px` }}>
                  {item.left ? (
                    <div
                      className="alder-code-row alder-diff-cell flex min-w-0 items-stretch border-r border-border/60"
                      data-diff-kind={item.left.kind}
                      data-indicator={diffIndicators}
                    >
                      <div
                        data-column-number={item.left.lineNumber}
                        className="flex min-w-[5.5ch] shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                      >
                        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                          <span>{item.left.lineNumber}</span>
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
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: locks split selection to left side on drag */}
                      <div
                        data-side="deletions"
                        onMouseDown={() => onCellMouseDown("deletions")}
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

                  {item.right ? (
                    <div
                      className="alder-code-row alder-diff-cell flex min-w-0 items-stretch"
                      data-diff-kind={item.right.kind}
                      data-indicator={diffIndicators}
                    >
                      <div
                        data-column-number={item.right.lineNumber}
                        className="flex min-w-[5.5ch] shrink-0 items-start justify-end pr-2.5 pl-2 text-right text-muted-foreground/60 select-none tabular-nums"
                      >
                        <span className="flex items-center" style={{ height: `${lineHeight}px` }}>
                          <span>{item.right.lineNumber}</span>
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
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: locks split selection to right side on drag */}
                      <div
                        data-side="additions"
                        onMouseDown={() => onCellMouseDown("additions")}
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
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

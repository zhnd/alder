"use client";

import { ChevronsDown, ChevronsUp, ChevronsUpDown, Loader2 } from "lucide-react";

import type { SeparatorRow } from "../viewport-diff/types";

type Props = {
  row: SeparatorRow;
  hydrating?: boolean;
  onExpand: (gapIndex: number, direction: "up" | "down" | "all") => void;
};

/**
 * Collapsed unchanged region bar ("N 行未修改") between diff hunks, with
 * expand-down / expand-up (20 lines) and expand-all actions.
 */
export function SeparatorBar({ row, hydrating, onExpand }: Props) {
  const { gapIndex, remaining, canExpandDown, canExpandUp, expandable, hunkContext } = row;
  const small = remaining <= 20;

  return (
    <div
      data-expand-index={gapIndex}
      className="flex h-7 items-center gap-1.5 border-y border-border/60 bg-muted/45 px-2 font-sans text-[11.5px] text-muted-foreground select-none dark:bg-canvas/55"
    >
      {expandable ? (
        <div className="flex items-center gap-0.5">
          {hydrating ? (
            <span className="flex h-5 items-center gap-1 px-1.5 text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              加载上下文…
            </span>
          ) : small ? (
            <button
              type="button"
              data-expand-button=""
              data-expand-all-button=""
              onClick={() => onExpand(gapIndex, "all")}
              className="flex h-5 items-center gap-1 rounded px-1.5 hover:bg-chrome-hover hover:text-foreground"
              title="展开全部未修改行"
            >
              <ChevronsUpDown className="size-3.5" />
              <span>展开 {remaining} 行</span>
            </button>
          ) : (
            <>
              {canExpandDown && (
                <button
                  type="button"
                  data-expand-button=""
                  data-expand-down=""
                  onClick={(e) => onExpand(gapIndex, e.shiftKey ? "all" : "down")}
                  className="flex h-5 items-center justify-center rounded px-1 hover:bg-chrome-hover hover:text-foreground"
                  title="向下展开 20 行（按住 Shift 展开全部）"
                  aria-label="向下展开 20 行"
                >
                  <ChevronsDown className="size-3.5" />
                </button>
              )}
              {canExpandUp && (
                <button
                  type="button"
                  data-expand-button=""
                  data-expand-up=""
                  onClick={(e) => onExpand(gapIndex, e.shiftKey ? "all" : "up")}
                  className="flex h-5 items-center justify-center rounded px-1 hover:bg-chrome-hover hover:text-foreground"
                  title="向上展开 20 行（按住 Shift 展开全部）"
                  aria-label="向上展开 20 行"
                >
                  <ChevronsUp className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                data-expand-button=""
                data-expand-all-button=""
                onClick={() => onExpand(gapIndex, "all")}
                className="flex h-5 items-center gap-1 rounded px-1.5 hover:bg-chrome-hover hover:text-foreground"
                title="展开全部未修改行"
              >
                <span>{remaining} 行未修改</span>
              </button>
            </>
          )}
        </div>
      ) : (
        <span className="px-1.5">{remaining} 行未修改</span>
      )}
      {hunkContext && (
        <span className="ml-2 min-w-0 truncate font-mono text-[11px] text-muted-foreground/75">{hunkContext}</span>
      )}
    </div>
  );
}

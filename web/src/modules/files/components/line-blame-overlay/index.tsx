"use client";

import { ChevronRight, FileStack, GitCommitHorizontal, History } from "lucide-react";

import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";

import { BLAME_CARD_CLOSE_DELAY_MS, BLAME_CARD_OPEN_DELAY_MS } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

export type { LineBlameHandle, LineBlameTarget } from "./types";

/**
 * Detached line-end blame overlay positioned in a sibling layer above the code
 * surface so hovering a line never mutates code row DOM or triggers inline reflow.
 * Hovering onto the label opens a commit HoverCard aligned over the cursor; clicking
 * inside the card opens the two-pane file history + diff dialog (or full commit).
 */
export function LineBlameOverlay(props: Props) {
  const { worktree, path } = props;
  const {
    labelRef,
    active,
    alignOffset,
    interactive,
    onOverlayEnter,
    onOverlayMove,
    onOverlayLeave,
    onCardEnter,
    onCardLeave,
    onCardOpenChange,
    onLabelClick,
    onOpenFileHistory,
    onOpenFullCommit,
    onStepPrevious,
    onOverlayWheel,
  } = useService(props);

  if (!active) return null;
  const commit = active.commit;
  const cardKey = `${worktree}:${path}:${active.lineNumber}:${active.left}:${active.top}`;

  return (
    <HoverCard
      key={cardKey}
      openDelay={BLAME_CARD_OPEN_DELAY_MS}
      closeDelay={BLAME_CARD_CLOSE_DELAY_MS}
      onOpenChange={onCardOpenChange}
    >
      <HoverCardTrigger asChild>
        <span
          ref={labelRef}
          aria-hidden={!interactive}
          data-visible="true"
          data-interactive={interactive ? "true" : undefined}
          onPointerEnter={interactive ? onOverlayEnter : undefined}
          onPointerMove={interactive ? onOverlayMove : undefined}
          onPointerLeave={interactive ? onOverlayLeave : undefined}
          onClick={interactive ? onLabelClick : undefined}
          onWheel={interactive ? onOverlayWheel : undefined}
          className="alder-blame-overlay"
          style={{
            transform: `translate3d(${active.left}px, ${active.top}px, 0)`,
            maxWidth: `${active.maxWidth}px`,
            height: `${active.lineHeight}px`,
            lineHeight: `${active.lineHeight}px`,
          }}
        >
          {active.text}
        </span>
      </HoverCardTrigger>
      {commit && interactive && (
        <HoverCardContent
          side="top"
          align="start"
          alignOffset={alignOffset}
          sideOffset={4}
          collisionPadding={8}
          onPointerEnter={onCardEnter}
          onPointerLeave={onCardLeave}
          onWheel={onOverlayWheel}
          className="w-[320px] p-1.5 text-[12.5px]"
        >
          <button
            type="button"
            onClick={onOpenFileHistory}
            className="group flex w-full cursor-pointer flex-col gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-chrome-hover"
          >
            <span className="flex items-start gap-1.5">
              <span className="min-w-0 flex-1 leading-snug font-medium text-foreground">{commit.summary}</span>
              <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground">
              <span>{commit.author}</span>
              <span>·</span>
              <span className="tabular-nums">{commit.absTime}</span>
              <span>·</span>
              <span className="font-mono text-foreground/80">{commit.shortSha}</span>
            </span>
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1 border-t border-border/60 pt-1">
            <button
              type="button"
              onClick={onOpenFileHistory}
              className="flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            >
              <GitCommitHorizontal className="size-3.5" />
              改动与历史
            </button>
            {onStepPrevious && (
              <button
                type="button"
                onClick={onStepPrevious}
                title="跳过本次提交，继续追溯上一版本的修改者"
                className="flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
              >
                <History className="size-3.5" />
                追溯上一版
              </button>
            )}
            <button
              type="button"
              onClick={onOpenFullCommit}
              className="ml-auto flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            >
              <FileStack className="size-3.5" />
              完整提交
            </button>
          </div>
        </HoverCardContent>
      )}
    </HoverCard>
  );
}

"use client";

import type { CodeScope } from "./libs";

export type { CodeScope } from "./libs";
export { useStickyLines } from "./use-sticky-lines";

type Props = {
  scopes: readonly CodeScope[];
  digits: number;
  lineHeight: number;
  onJump: (lineNumber: number) => void;
};

/**
 * Pinned scope headers (WebStorm / VS Code Sticky Lines) overlaid cleanly at the
 * top of code and diff surfaces. Positioned absolutely so the scroller's top and
 * height never shift (keeping BlameGutter and FindOverviewRuler pixel-aligned).
 */
export function StickyLines({ scopes, digits, lineHeight, onJump }: Props) {
  if (scopes.length === 0) return null;
  const rowHeight = Math.max(20, Math.min(lineHeight, 24));
  return (
    <nav
      data-sticky-lines=""
      aria-label="当前作用域"
      className="absolute inset-x-0 top-0 z-15 border-b border-border/70 bg-code-bg/95 font-mono text-[length:var(--diffs-font-size,13px)] shadow-[0_2px_6px_rgb(0_0_0/0.05)] backdrop-blur-[2px] select-none dark:shadow-[0_2px_8px_rgb(0_0_0/0.25)]"
    >
      {scopes.map((s) => (
        <button
          key={s.startLine}
          type="button"
          onClick={() => onJump(s.startLine)}
          title={`跳到第 ${s.startLine} 行`}
          style={{ height: `${rowHeight}px`, lineHeight: `${rowHeight}px` }}
          className="flex w-full cursor-pointer items-center gap-2 pr-5 pl-2 text-left transition-colors hover:bg-chrome-hover"
        >
          <span
            className="shrink-0 text-right text-muted-foreground/60 tabular-nums"
            style={{ minWidth: `calc(${digits}ch + 0.5rem)` }}
          >
            {s.startLine}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-foreground/85"
            style={{ paddingLeft: `${Math.min(s.depth, 4) * 10}px` }}
          >
            {s.text}
          </span>
        </button>
      ))}
    </nav>
  );
}

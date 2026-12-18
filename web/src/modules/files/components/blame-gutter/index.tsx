"use client";

import { TimeLabel } from "@/components/time-label";
import { absTime } from "@/lib/time";
import { cn } from "@/lib/utils";

import { BLAME_WIDTH } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * GitLens-style file blame next to the code: one block per run of lines from
 * the same commit, with author, age and message on its first line. Positions
 * come from a rendered line element plus the code line height, so the column
 * follows CodeView's virtualized scrolling.
 */
export function BlameGutter(props: Props) {
  const { path } = props;
  const { onOpen, q, geo, blocks, lineHeight } = useService(props);

  return (
    <aside
      className="relative shrink-0 overflow-hidden border-r bg-muted/60 text-[12.5px]"
      style={{ width: BLAME_WIDTH }}
      aria-label="逐行追溯"
    >
      {q.error ? (
        <p className="p-3 text-muted-foreground">无法追溯：{q.error.message}</p>
      ) : !q.data || !geo ? (
        <p className="p-3 text-muted-foreground">追溯中…</p>
      ) : (
        blocks.map((b, i) => {
          const y = geo.line1 + (b.start - 1) * lineHeight - geo.top;
          const h = b.count * lineHeight;
          if (y + h < -lineHeight || y > geo.height + lineHeight) return null;
          const prev = blocks[i - 1];
          return (
            <button
              key={`${b.start}:${b.sha}`}
              type="button"
              disabled={b.c.uncommitted}
              onClick={() => onOpen(b.sha, b.c.filename || path, { historyPath: path, line: b.start })}
              title={
                b.c.uncommitted
                  ? "尚未提交的改动"
                  : `${b.c.summary}\n${b.c.author}，${absTime(b.c.time)}\n${b.sha}\n\n点击查看这次提交对这个文件的改动`
              }
              className={cn(
                "absolute inset-x-0 flex items-start gap-2 pr-2 pl-2.5 text-left hover:bg-chrome-hover disabled:cursor-default",
                prev && "border-t border-border/60",
              )}
              style={{ top: y, height: h }}
            >
              <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: b.color }} aria-hidden />
              <span
                className="relative flex min-w-0 flex-1 items-baseline gap-2"
                // sticky label: stays in view while the rest of a long block scrolls by
                style={{
                  height: lineHeight,
                  lineHeight: `${lineHeight}px`,
                  top: Math.max(0, Math.min(-y, h - lineHeight)),
                }}
              >
                {b.c.uncommitted ? (
                  <span className="text-signal">尚未提交</span>
                ) : (
                  <>
                    <span className="max-w-20 shrink-0 truncate text-foreground/85">{b.c.author}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{b.c.summary}</span>
                    <TimeLabel sec={b.c.time} className="shrink-0 text-muted-foreground tabular-nums" />
                  </>
                )}
              </span>
            </button>
          );
        })
      )}
    </aside>
  );
}

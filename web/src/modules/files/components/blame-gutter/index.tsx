"use client";

import { History } from "lucide-react";

import { ListContextMenu } from "@/components/list-context-menu";
import { TimeLabel } from "@/components/time-label";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { absTime } from "@/lib/time";
import { cn } from "@/lib/utils";

import { BLAME_WIDTH } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * GitLens/WebStorm-style file blame next to the code: one block per run of lines
 * from the same commit, with author, age, message, and one-click "Annotate
 * Previous Revision" stepping. Positions follow CodeView's virtualized scroll.
 */
export function BlameGutter(props: Props) {
  const { path } = props;
  const { onOpen, onBlamePrevious, copySha, q, geo, blocks, blockByKey, lineHeight } = useService(props);

  return (
    <ListContextMenu
      items={(key) => {
        const b = blockByKey.get(key);
        if (!b || b.c.uncommitted) return null;
        return (
          <>
            <ContextMenuItem onSelect={() => onOpen(b.sha, b.c.filename || path, { historyPath: path, line: b.start })}>
              查看此次提交对文件的改动
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => onOpen(b.sha)}>查看完整提交</ContextMenuItem>
            {b.c.prev_sha && onBlamePrevious && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onSelect={() =>
                    onBlamePrevious(b.c.prev_sha!, b.c.prev_filename || b.c.filename || path, b.c.summary)
                  }
                >
                  追溯上一版本（跳过此次提交）
                </ContextMenuItem>
              </>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => copySha(b.sha)}>复制提交号（{b.sha.slice(0, 7)}）</ContextMenuItem>
          </>
        );
      }}
    >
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
            const key = `${b.start}:${b.sha}`;
            return (
              <div
                key={key}
                data-menu-key={b.c.uncommitted ? undefined : key}
                className={cn(
                  "group/blame absolute inset-x-0 flex items-start pr-1.5 pl-2.5 text-left hover:bg-chrome-hover",
                  prev && "border-t border-border/60",
                )}
                style={{ top: y, height: h }}
              >
                <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: b.color }} aria-hidden />
                <span
                  className="relative flex min-w-0 flex-1 items-center gap-1.5"
                  // sticky label: stays in view while the rest of a long block scrolls by
                  style={{
                    height: lineHeight,
                    lineHeight: `${lineHeight}px`,
                    top: Math.max(0, Math.min(-y, h - lineHeight)),
                  }}
                >
                  <button
                    type="button"
                    disabled={b.c.uncommitted}
                    onClick={() => onOpen(b.sha, b.c.filename || path, { historyPath: path, line: b.start })}
                    title={
                      b.c.uncommitted
                        ? "尚未提交的改动"
                        : `${b.c.summary}\n${b.c.author}，${absTime(b.c.time)}\n${b.sha}\n\n点击查看改动 · 右键可追溯上一版本`
                    }
                    className="flex min-w-0 flex-1 items-baseline gap-2 text-left disabled:cursor-default"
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
                  </button>
                  {!b.c.uncommitted && b.c.prev_sha && onBlamePrevious && (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label="追溯上一版本"
                      title="追溯上一版本（跳过此次提交）"
                      onClick={(e) => {
                        e.stopPropagation();
                        onBlamePrevious(b.c.prev_sha!, b.c.prev_filename || b.c.filename || path, b.c.summary);
                      }}
                      className="hidden size-5 shrink-0 items-center justify-center rounded text-muted-foreground group-hover/blame:flex hover:bg-chrome-active hover:text-foreground"
                    >
                      <History className="size-3" />
                    </button>
                  )}
                </span>
              </div>
            );
          })
        )}
      </aside>
    </ListContextMenu>
  );
}

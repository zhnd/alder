"use client";

import { GitFork } from "lucide-react";
import { memo } from "react";

import { TimeLabel } from "@/components/time-label";
import { CHIP } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { GRAPH_COLS, GRAPH_ROW_HEIGHT } from "../../constants";
import { rankRefs } from "../../libs";
import { Avatar } from "../avatar";
import { GraphSvg } from "../graph-svg";
import { RefBadge } from "../ref-badge";
import type { Props } from "./types";

/**
 * One commit row. Memoized: scrolling (new virtual positions) and selection
 * changes re-render only the rows whose position or selection changed.
 */
export const CommitRow = memo(function CommitRow({
  row,
  xs,
  top,
  selected,
  secondarySelected,
  dim,
  forkPoint,
  onSelect,
  actions,
}: Props) {
  const c = row.commit;
  // one ref beside the message, the rest as a count (all of them in the details and on hover)
  const [ref, ...more] = rankRefs(c.refs);
  const highlighted = selected || !!secondarySelected;
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the listbox around the rows has the focus and the keys (↑↓, Enter)
    // biome-ignore lint/a11y/useKeyWithClickEvents: same
    <div
      role="option"
      data-menu-key={c.sha}
      aria-selected={highlighted}
      onClick={(e) => onSelect(c.sha, e.metaKey || e.ctrlKey || e.shiftKey)}
      onDoubleClick={() => actions.openCommit(c.sha)}
      className={cn(
        "absolute inset-x-0 grid cursor-default items-center gap-3 px-3 text-[13px] hover:bg-chrome-hover",
        GRAPH_COLS,
        selected && "bg-signal-soft hover:bg-signal-soft",
        secondarySelected && "bg-signal-soft/75 ring-1 ring-inset ring-signal/35 hover:bg-signal-soft/85",
        dim && !highlighted && "opacity-45",
      )}
      style={{ top, height: GRAPH_ROW_HEIGHT }}
    >
      {/* Stays inside its column. When narrow, the ref badges give way first
          (they shrink, then are cut off); the message keeps at least 6rem. */}
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        <GraphSvg row={row} xs={xs} />
        <span className={cn("min-w-24 truncate", row.isHead && "font-semibold")}>{c.subject}</span>
        {forkPoint && (
          <span
            className={cn(CHIP, "shrink-0 bg-chrome-hover text-muted-foreground")}
            title="当前分支从这里分出：之后的提交是它自己的"
          >
            <GitFork className="size-3" />
            分叉点
          </span>
        )}
        {ref && (
          <span
            className="flex min-w-0 shrink-[999] items-center gap-1 overflow-hidden"
            title={more.length > 0 ? c.refs.map((r) => r.name).join("\n") : undefined}
          >
            <span className="flex min-w-0 max-w-56">
              <RefBadge r={ref} short />
            </span>
            {more.length > 0 && (
              <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">+{more.length}</span>
            )}
          </span>
        )}
      </span>
      <span className="hidden min-w-0 items-center gap-1.5 text-muted-foreground @[560px]:flex">
        <Avatar name={c.author} size={18} />
        <span className="truncate" title={c.email}>
          {c.author}
        </span>
      </span>
      <TimeLabel sec={c.time} className="hidden truncate text-muted-foreground tabular-nums @[420px]:block" />
      <span className="hidden font-mono text-[12.5px] text-muted-foreground/80 @[680px]:inline">
        {c.sha.slice(0, 7)}
      </span>
    </div>
  );
});

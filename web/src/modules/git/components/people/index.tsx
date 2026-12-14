"use client";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { TimeLabel } from "@/components/time-label";
import { absTime } from "@/lib/time";
import { cn } from "@/lib/utils";

import { Avatar } from "../avatar";
import { MoreButton } from "../more-button";
import { SectionHeader } from "../section-header";
import { WINDOWS } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

export function People(props: Props) {
  const { filter, actions } = props;
  const { days, setDays, r, items, truncated, sampledLimit, max, limit, showMore } = useService(props);
  return (
    <section>
      <SectionHeader
        filter={filter}
        count={r.data ? items.length : undefined}
        extra={
          <span className="flex gap-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w.label}
                type="button"
                onClick={() => setDays(w.days)}
                className={cn(
                  "rounded-md px-1.5 text-[12.5px] leading-5 hover:text-foreground",
                  days === w.days && "bg-chrome-active text-foreground",
                )}
              >
                {w.label}
              </button>
            ))}
          </span>
        }
      />
      {r.error ? (
        <PaneMessage tone="error">{r.error.message}</PaneMessage>
      ) : !r.data ? (
        <PaneSkeleton rows={6} />
      ) : items.length === 0 ? (
        <PaneMessage>这段时间没有提交</PaneMessage>
      ) : (
        <>
          {truncated && (
            <p className="px-3.5 pb-1.5 text-[11.5px] text-muted-foreground">
              仅统计最近 {sampledLimit.toLocaleString()} 个提交（更早历史未计入）
            </p>
          )}
          <ul className="px-1.5">
            {items.slice(0, limit).map((c) => (
              <li key={c.email}>
                <button
                  type="button"
                  onClick={() => actions.showInGraph(`@${c.email}`)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-chrome-hover"
                  title={`${c.name} <${c.email}>\n第一次提交 ${absTime(c.first)}，最近一次 ${absTime(c.last)}\n单击在提交图中只看 TA 的提交`}
                >
                  <Avatar name={c.name} size={20} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex items-baseline gap-2 text-[13px]">
                      <span className="truncate">{c.name}</span>
                      <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                        {c.commits.toLocaleString()} 个提交
                      </span>
                    </span>
                    {/* share of commits in this window: a thin neutral bar, not a fill */}
                    <span className="h-0.5 rounded-full bg-chrome-active">
                      <span
                        className="block h-full rounded-full bg-foreground/35"
                        style={{ width: `${Math.max(2, (c.commits / max) * 100)}%` }}
                      />
                    </span>
                  </span>
                  <TimeLabel
                    sec={c.last}
                    className="min-w-14 shrink-0 text-right text-[12.5px] text-muted-foreground"
                  />
                </button>
              </li>
            ))}
            {items.length > limit && <MoreButton left={items.length - limit} onClick={showMore} />}
          </ul>
        </>
      )}
    </section>
  );
}

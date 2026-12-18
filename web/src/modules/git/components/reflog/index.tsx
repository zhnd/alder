"use client";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { TimeLabel } from "@/components/time-label";

import { SectionHeader } from "../section-header";
import type { Props } from "./types";
import { useService } from "./use-service";

/** Read-only HEAD reflog timeline (Tower/Fork style): inspect where HEAD moved without mutating git. */
export function Reflog(props: Props) {
  const { filter, actions } = props;
  const { r, items } = useService(props);

  return (
    <section>
      <SectionHeader filter={filter} count={r.data ? items.length : undefined} />
      {r.error ? (
        <PaneMessage tone="error">{r.error.message}</PaneMessage>
      ) : !r.data ? (
        <PaneSkeleton rows={6} />
      ) : items.length === 0 ? (
        <PaneMessage>{props.q ? "没有匹配的操作记录" : "没有操作日志"}</PaneMessage>
      ) : (
        <ul className="px-1.5">
          {items.map((entry) => (
            <li key={`${entry.selector}:${entry.sha}`}>
              <button
                type="button"
                onClick={() => actions.openCommit(entry.sha)}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left hover:bg-chrome-hover"
                title={`点击查看提交 ${entry.sha.slice(0, 7)}`}
              >
                <span className="truncate text-[13px] text-foreground">{entry.action}</span>
                <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <span className="font-mono">{entry.selector}</span>
                  <span className="font-mono opacity-80">{entry.sha.slice(0, 7)}</span>
                  <TimeLabel sec={entry.time} className="ml-auto shrink-0" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

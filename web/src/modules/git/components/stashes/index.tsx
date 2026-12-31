"use client";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { TimeLabel } from "@/components/time-label";

import { SectionHeader } from "../section-header";
import type { Props } from "./types";
import { useService } from "./use-service";

export function Stashes(props: Props) {
  const { filter, actions } = props;
  const { r } = useService(props);
  return (
    <section>
      <SectionHeader filter={filter} count={r.data?.length} />
      {r.error ? (
        <PaneMessage tone="error">{r.error.message}</PaneMessage>
      ) : !r.data ? (
        <PaneSkeleton rows={5} />
      ) : r.data.length === 0 ? (
        <PaneMessage>没有 stash</PaneMessage>
      ) : (
        <ul className="px-1.5">
          {r.data.map((st) => (
            <li key={st.sha}>
              <button
                type="button"
                onClick={() => actions.openCommit(st.sha)}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left hover:bg-chrome-hover"
                title="查看这个 stash 改了什么（相对它保存时的提交）"
              >
                <span className="flex items-center gap-2 text-[13px]">
                  <span className="min-w-0 truncate">{st.message.replace(/^(?:WIP on|On) [^:]+: /, "")}</span>
                </span>
                <span className="flex gap-2 text-[12.5px] text-muted-foreground">
                  <span className="font-mono">{st.name}</span>
                  <span className="truncate">{st.message.match(/^(?:WIP on|On) ([^:]+):/)?.[1] ?? ""}</span>
                  <TimeLabel sec={st.time} className="ml-auto shrink-0" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

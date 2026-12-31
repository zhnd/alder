"use client";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneMessage, PaneSkeleton } from "@/components/pane";

import { BranchMenuItems } from "../branch-menu-items";
import { BranchRow } from "../branch-row";
import { SectionHeader } from "../section-header";
import type { Props } from "./types";
import { useService } from "./use-service";

export function RemoteBranches(props: Props) {
  const { filter, actions } = props;
  const { r } = useService(props);
  return (
    <section>
      <SectionHeader filter={filter} count={r.data?.total} />
      {r.error ? (
        <PaneMessage tone="error">{r.error.message}</PaneMessage>
      ) : !r.data ? (
        <PaneSkeleton rows={6} />
      ) : r.data.items.length === 0 ? (
        <PaneMessage>{filter ? "没有匹配的远程分支" : "没有远程分支"}</PaneMessage>
      ) : (
        <ListContextMenu
          items={(name) => {
            const b = r.data.items.find((x) => x.name === name);
            return b ? <BranchMenuItems b={b} remote actions={actions} /> : null;
          }}
        >
          <ul className="px-1.5">
            {r.data.items.map((b) => (
              <BranchRow key={b.name} b={b} remote actions={actions} />
            ))}
            {r.data.total > r.data.items.length && (
              <PaneMessage>只显示最近更新的 {r.data.items.length} 个，用上面的筛选框找其他分支</PaneMessage>
            )}
          </ul>
        </ListContextMenu>
      )}
    </section>
  );
}

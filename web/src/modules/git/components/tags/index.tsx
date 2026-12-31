"use client";

import { api } from "@/api";

import { ListContextMenu } from "@/components/list-context-menu";
import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { TimeLabel } from "@/components/time-label";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";

import { REPO_ROW } from "../../constants";
import { hostName, webCommitUrl } from "../../git-links";
import { copy } from "../../libs";
import { SectionHeader } from "../section-header";
import type { Props } from "./types";
import { useService } from "./use-service";

export function Tags(props: Props) {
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
        <PaneMessage>{filter ? "没有匹配的标签" : "没有标签"}</PaneMessage>
      ) : (
        <ListContextMenu
          items={(name) => {
            const t = r.data.items.find((x) => x.name === name);
            if (!t) return null;
            return (
              <>
                <ContextMenuItem onSelect={() => actions.openCommit(t.sha)}>查看标签所在的提交</ContextMenuItem>
                <ContextMenuItem onSelect={() => actions.compareWith(t.name)}>与工作区对比</ContextMenuItem>
                <ContextMenuItem onSelect={() => actions.showInGraph(`branch:${t.name}`)}>
                  在提交图中查看
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => copy(t.name, "已复制标签名")}>复制标签名</ContextMenuItem>
                {actions.web && (
                  <ContextMenuItem onSelect={() => api.openUrl(webCommitUrl(actions.web!, t.sha))}>
                    在 {hostName(actions.web)} 上打开
                  </ContextMenuItem>
                )}
              </>
            );
          }}
        >
          <ul className="px-1.5">
            {r.data.items.map((t) => (
              <li key={t.name} data-menu-key={t.name}>
                <button type="button" onClick={() => actions.openCommit(t.sha)} className={REPO_ROW} title={t.subject}>
                  <span className="min-w-0 truncate text-foreground/85">{t.name}</span>
                  <TimeLabel sec={t.time} className="ml-auto shrink-0 pl-2 text-[12.5px] text-muted-foreground" />
                </button>
              </li>
            ))}
            {r.data.total > r.data.items.length && (
              <PaneMessage>只显示最近的 {r.data.items.length} 个，用上面的筛选框找其他标签</PaneMessage>
            )}
          </ul>
        </ListContextMenu>
      )}
    </section>
  );
}

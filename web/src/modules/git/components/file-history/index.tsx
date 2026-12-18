"use client";

import { History, X } from "lucide-react";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { VirtualList } from "@/components/virtual-list";

import { HistoryItem } from "../history-item";
import type { Props } from "./types";
import { useService } from "./use-service";

export function FileHistory(props: Props) {
  const { path, range, onClearRange, selected, onOpen, onOpenRevision, hideHeader } = props;
  const { entries, loaded, error, name, onEndReached, loadingMore } = useService(props);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!hideHeader && (
        <p className="flex items-center gap-1.5 px-3.5 pb-1.5 text-[12.5px] text-muted-foreground">
          <History className="size-3.5" />
          <span className="truncate text-foreground">{name}</span>
          {range && (
            <span className="flex shrink-0 items-center gap-1 rounded-md bg-chrome-active py-0.5 pr-1 pl-1.5 text-foreground">
              第 {range.start}
              {range.end > range.start ? `–${range.end}` : ""} 行
              {onClearRange && (
                <button
                  type="button"
                  onClick={onClearRange}
                  aria-label="查看整个文件的历史"
                  className="rounded p-0.5 hover:bg-foreground/10"
                >
                  <X className="size-3" />
                </button>
              )}
            </span>
          )}
          {loaded && <span className="ml-auto shrink-0 tabular-nums">{entries.length} 个提交</span>}
        </p>
      )}
      {error ? (
        <PaneMessage tone="error">读取历史失败：{error.message}</PaneMessage>
      ) : !loaded ? (
        <PaneSkeleton rows={6} />
      ) : entries.length === 0 ? (
        <PaneMessage>{range ? "这几行还没有被提交过" : "这个文件还没有被提交过"}</PaneMessage>
      ) : (
        <VirtualList
          className="px-1.5 pb-2"
          items={entries}
          getKey={(e) => e.sha}
          estimateSize={56}
          scrollToKey={selected}
          onEndReached={onEndReached}
          footer={loadingMore ? <p className="px-2 py-2 text-xs text-muted-foreground">读取更早的提交…</p> : null}
          renderItem={(e) => (
            <div className="group relative">
              <HistoryItem
                commit={e}
                note={e.path !== path ? `当时叫 ${e.path}` : e.status === "A" ? "新增" : null}
                selected={e.sha === selected}
                onClick={() => onOpen(e.sha, e.path)}
              />
              {e.status !== "D" && (
                <button
                  type="button"
                  onClick={() => onOpenRevision(e.sha, e.path)}
                  className="absolute top-1.5 right-2.5 hidden rounded-md border bg-island px-1.5 text-[11.5px] text-muted-foreground group-hover:block hover:text-foreground"
                  title="查看这个版本的完整文件"
                >
                  查看此版本
                </button>
              )}
            </div>
          )}
        />
      )}
    </div>
  );
}

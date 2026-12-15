"use client";

import { Check, Copy, FileStack, GitCompareArrows } from "lucide-react";

import { PaneSkeleton } from "@/components/pane";
import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { rankRefs } from "../../libs";
import { Avatar } from "../avatar";
import { ChangedFiles } from "../changed-files";
import { FileViewToggle } from "../file-view-toggle";
import { RefBadge } from "../ref-badge";
import type { Props } from "./types";
import { useService } from "./use-service";

/** Right-hand panel: the selected commit's message, pinned actions and changed files. */
export function CommitDetails(props: Props) {
  const { openPath, actions } = props;
  const { q, view, setView, body, setBodyEl, longBody, expanded, toggleExpanded, copiedSha, copySha, add, del } =
    useService(props);
  if (q.error) return <p className="p-4 text-sm text-destructive">{q.error.message}</p>;
  if (!q.data) return <PaneSkeleton rows={6} className="p-4" />;
  const c = q.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex max-h-[50%] shrink-0 flex-col border-b border-border/70">
        <div className="min-h-0 overflow-y-auto px-4 pt-4 pb-3">
          <p className="text-[15px] leading-snug font-semibold tracking-tight">{c.subject}</p>
          {body && (
            <>
              <p
                ref={setBodyEl}
                className={cn(
                  "mt-2 text-[13px] leading-relaxed whitespace-pre-wrap text-foreground/70",
                  !expanded && "line-clamp-4",
                )}
              >
                {body}
              </p>
              {longBody && (
                <button type="button" onClick={toggleExpanded} className="mt-1 text-[13px] text-signal hover:underline">
                  {expanded ? "收起" : "展开全文"}
                </button>
              )}
            </>
          )}
          <div className="mt-3.5 flex items-center gap-2 text-[13px] text-muted-foreground">
            <Avatar name={c.author} size={20} />
            <span className="truncate text-foreground/85">{c.author}</span>
            <TimeLabel sec={c.time} className="shrink-0" />
            <button
              type="button"
              onClick={copySha}
              title={`点击复制完整提交号（${c.sha}）`}
              className="ml-auto flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground"
            >
              <span>{c.sha.slice(0, 7)}</span>
              {copiedSha ? <Check className="size-3 text-git-add" /> : <Copy className="size-3 opacity-70" />}
            </button>
          </div>
          {c.refs.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {rankRefs(c.refs)
                .slice(0, 8)
                .map((r) => (
                  <RefBadge key={`${r.kind}:${r.name}`} r={r} />
                ))}
              {c.refs.length > 8 && <span className="text-[11.5px] text-muted-foreground">+{c.refs.length - 8}</span>}
            </div>
          )}
        </div>
        {/* Primary actions stay pinned below the scrollable message so they are never clipped */}
        <div className="flex shrink-0 flex-wrap gap-1.5 px-4 pb-3.5">
          <Button
            variant="secondary"
            size="sm"
            className="h-7 gap-1.5 rounded-lg bg-chrome-hover text-[13px] font-normal shadow-none hover:bg-chrome-active"
            onClick={() => actions.openCommit(c.sha)}
          >
            <FileStack className="size-3.5" />
            查看全部 diff
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="h-7 gap-1.5 rounded-lg bg-chrome-hover text-[13px] font-normal shadow-none hover:bg-chrome-active"
            onClick={() => actions.compareWith(c.sha)}
          >
            <GitCompareArrows className="size-3.5" />
            与工作区对比
          </Button>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3.5 pb-1.5 text-[13px] font-semibold text-muted-foreground">
        <span>{c.files.length} 个文件</span>
        <span className="font-mono text-[12.5px] font-normal">
          <span className="text-git-add">+{add}</span> <span className="text-git-del">−{del}</span>
        </span>
        <span className="ml-auto">
          <FileViewToggle view={view} onChange={setView} />
        </span>
      </div>
      <ChangedFiles
        className="px-1.5 pb-3"
        files={c.files}
        view={view}
        selectedPath={openPath}
        onOpen={(f) => actions.openFile(c.sha, f.path)}
      />
    </div>
  );
}

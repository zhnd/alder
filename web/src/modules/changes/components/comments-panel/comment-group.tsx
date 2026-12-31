"use client";

import { Check, Copy, Pencil, RotateCcw, Trash2 } from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

import type { CommentFileGroup, CommentStatus, ReviewComment } from "../../comments-store";
import { CommentEditor } from "../comment-editor";

export const ROW_ACT =
  "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground";

type Props = {
  group: CommentFileGroup;
  activeTab: CommentStatus;
  skipped: ReadonlySet<string>;
  editingId: string | null;
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (id: string, text: string) => void;
  onToggle: (id: string) => void;
  onShowFile: (path: string) => void;
  onShowComment: (comment: ReviewComment) => void;
  onCopySingle: (comment: ReviewComment) => void;
  onMarkResolved: (id: string) => void;
  onReopenPending: (id: string) => void;
  onRemoveOne: (comment: ReviewComment) => void;
};

/** One file's (or general) comments group inside CommentsPanel. */
export function CommentGroup({
  group,
  activeTab,
  skipped,
  editingId,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onToggle,
  onShowFile,
  onShowComment,
  onCopySingle,
  onMarkResolved,
  onReopenPending,
  onRemoveOne,
}: Props) {
  return (
    <div className="px-1 py-1">
      {group.path ? (
        <button
          type="button"
          onClick={() => onShowFile(group.path)}
          className="w-full truncate rounded px-2 py-0.5 text-left font-mono text-[12px] text-foreground/80 hover:bg-chrome-hover"
          title={`查看 ${group.path}`}
        >
          {group.path}
        </button>
      ) : (
        <div className="px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground">全局意见</div>
      )}
      {group.comments.map((c) => {
        if (editingId === c.id) {
          return (
            <div key={c.id} className="my-1 rounded-md border bg-chrome/40 px-2.5 py-2">
              <CommentEditor
                initial={c.text}
                code={c.start > 0 ? c.code : undefined}
                submitLabel="保存"
                onSave={(text) => onSaveEdit(c.id, text)}
                onCancel={onCancelEdit}
              />
            </div>
          );
        }
        const snippet = c.code.trim().split("\n")[0] ?? "";
        const loc = !c.path
          ? "全局"
          : c.start === 0
            ? "文件"
            : `${c.side === "deletions" ? "旧 " : ""}${c.start === c.end ? `L${c.start}` : `L${c.start}–${c.end}`}`;
        const linesAddressed = activeTab === "sent" && c.addressed === "lines";
        const fileAddressed = activeTab === "sent" && c.addressed === "file";
        return (
          <div key={c.id} className="group/row flex items-start gap-1 rounded px-2 hover:bg-chrome-hover">
            {activeTab === "pending" && (
              <Checkbox
                checked={!skipped.has(c.id)}
                onCheckedChange={() => onToggle(c.id)}
                aria-label="复制时包含这条评论"
                className="mt-1.5"
              />
            )}
            <button
              type="button"
              onClick={() => onShowComment(c)}
              disabled={!c.path}
              className={cn(
                "flex min-w-0 flex-1 flex-col gap-0.5 px-1 py-1 text-left",
                !c.path && "cursor-default",
                activeTab === "pending" && skipped.has(c.id) && "opacity-55",
              )}
            >
              <span className="flex items-baseline gap-2 text-[13px]">
                <span className="w-12 shrink-0 text-[11.5px] text-muted-foreground tabular-nums">{loc}</span>
                <span className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap text-foreground">{c.text}</span>
              </span>
              {snippet && (
                <span className="ml-14 truncate font-mono text-[11px] text-muted-foreground/80">{snippet}</span>
              )}
              {activeTab === "sent" && (linesAddressed || fileAddressed || c.sentAt) && (
                <span className="ml-14 flex flex-wrap items-center gap-1.5 text-[11px]">
                  {linesAddressed && (
                    <span className="rounded bg-git-add/12 px-1 py-0.25 font-medium text-git-add">可能已处理</span>
                  )}
                  {fileAddressed && (
                    <span className="rounded bg-caution-soft px-1 py-0.25 font-medium text-caution">文件已改</span>
                  )}
                  {c.sentAt && (
                    <span className="text-muted-foreground">
                      已复制于 <TimeLabel sec={Math.floor(c.sentAt / 1000)} />
                    </span>
                  )}
                </span>
              )}
            </button>
            <span
              className={cn(
                "mt-1 flex shrink-0 items-center gap-0.5 transition-opacity",
                linesAddressed ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-within:opacity-100",
              )}
            >
              <button
                type="button"
                title="编辑此条"
                aria-label="编辑此条"
                onClick={() => onStartEdit(c.id)}
                className={ROW_ACT}
              >
                <Pencil className="size-3" />
              </button>
              <button
                type="button"
                title="复制此条"
                aria-label="复制此条"
                onClick={() => onCopySingle(c)}
                className={ROW_ACT}
              >
                <Copy className="size-3" />
              </button>
              {activeTab !== "resolved" ? (
                <button
                  type="button"
                  title="标记已解决"
                  aria-label="标记已解决"
                  onClick={() => onMarkResolved(c.id)}
                  className={cn(ROW_ACT, linesAddressed ? "text-git-add hover:bg-git-add/15" : "hover:text-git-add")}
                >
                  <Check className="size-3" />
                </button>
              ) : (
                <button
                  type="button"
                  title="重开为待发"
                  aria-label="重开为待发"
                  onClick={() => onReopenPending(c.id)}
                  className={ROW_ACT}
                >
                  <RotateCcw className="size-3" />
                </button>
              )}
              {activeTab === "sent" && (
                <button
                  type="button"
                  title="退回待发"
                  aria-label="退回待发"
                  onClick={() => onReopenPending(c.id)}
                  className={ROW_ACT}
                >
                  <RotateCcw className="size-3" />
                </button>
              )}
              <button
                type="button"
                title="删除（可撤销）"
                aria-label="删除"
                onClick={() => onRemoveOne(c)}
                className={ROW_ACT}
              >
                <Trash2 className="size-3" />
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

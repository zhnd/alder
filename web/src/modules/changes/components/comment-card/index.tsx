"use client";

import { Check, Copy, Pencil, RotateCcw, Trash2 } from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { cn } from "@/lib/utils";

import { CommentEditor } from "../comment-editor";
import type { CommentCardProps } from "./types";
import { useService } from "./use-service";

const ACTION =
  "flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-chrome-hover hover:text-foreground";

/** One saved comment under its lines (or at file/worktree level): status, copy, resolve, edit, delete. */
export function CommentCard(props: CommentCardProps) {
  const { comment, outdated } = props;
  const {
    editing,
    applying,
    canApplySuggestion,
    status,
    startEditing,
    cancelEditing,
    save,
    remove,
    copySingle,
    toggleResolved,
    reopenPending,
    applyCode,
    lines,
    parts,
    hasCode,
  } = useService(props);
  const likelyAddressed = status === "sent" && outdated;
  return (
    <div
      className={cn(
        "group/comment rounded-md border bg-island px-3 py-2 font-sans",
        likelyAddressed && "border-git-add/40",
        !likelyAddressed && status === "sent" && "border-caution/35",
        status === "resolved" && "opacity-70",
      )}
    >
      <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <span>{hasCode && comment.side === "deletions" ? `旧代码${lines}` : lines}</span>
        <TimeLabel sec={Math.floor(comment.createdAt / 1000)} />
        {comment.round && status !== "pending" && (
          <span className="rounded bg-chrome-hover px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
            第 {comment.round} 轮
          </span>
        )}
        {likelyAddressed ? (
          <span
            className="rounded bg-git-add/12 px-1.5 py-0.5 text-[10.5px] font-medium text-git-add"
            title="发给 agent 后这几行代码已发生改动，核验无误后可点击确认解决"
          >
            可能已处理
          </span>
        ) : status === "sent" ? (
          <span
            className="rounded bg-caution-soft px-1.5 py-0.5 text-[10.5px] font-medium text-caution"
            title="已复制到剪贴板，粘贴给 agent 修改后可在此核验"
          >
            待验证
          </span>
        ) : null}
        {status === "resolved" && (
          <span className="rounded bg-git-add/12 px-1.5 py-0.5 text-[10.5px] font-medium text-git-add">已解决</span>
        )}
        {outdated && !likelyAddressed && (
          <span className="text-caution" title="写评论之后，这几行代码被改掉了，在文件里找不到原样">
            已过时
          </span>
        )}
        {!editing && (
          <span
            className={cn(
              "ml-auto flex items-center gap-0.5 transition-opacity",
              likelyAddressed ? "opacity-100" : "opacity-0 group-hover/comment:opacity-100 focus-within:opacity-100",
            )}
          >
            {likelyAddressed && (
              <button
                type="button"
                onClick={toggleResolved}
                className="mr-1 flex h-6 items-center gap-1 rounded bg-git-add/12 px-2 text-[11.5px] font-medium text-git-add hover:bg-git-add/20"
              >
                <Check className="size-3" />
                确认解决
              </button>
            )}
            <button
              type="button"
              aria-label="复制此条评论"
              title="复制此条评论"
              onClick={() => void copySingle()}
              className={ACTION}
            >
              <Copy className="size-3.5" />
            </button>
            {status === "sent" && (
              <button
                type="button"
                aria-label="退回待发"
                title="退回待发（下次可重新发给 agent）"
                onClick={reopenPending}
                className={ACTION}
              >
                <RotateCcw className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              aria-label={status === "resolved" ? "重新打开评论" : "标记为已解决"}
              title={status === "resolved" ? "重新打开为待发" : "标记为已解决"}
              onClick={toggleResolved}
              className={cn(ACTION, status !== "resolved" && "hover:text-git-add")}
            >
              {status === "resolved" ? <RotateCcw className="size-3.5" /> : <Check className="size-3.5" />}
            </button>
            <button type="button" aria-label="编辑评论" title="编辑" onClick={startEditing} className={ACTION}>
              <Pencil className="size-3.5" />
            </button>
            <button type="button" aria-label="删除评论" title="删除" onClick={remove} className={ACTION}>
              <Trash2 className="size-3.5" />
            </button>
          </span>
        )}
      </div>
      {outdated && hasCode && (
        <pre className="mt-1.5 max-h-24 overflow-hidden rounded bg-chrome-hover px-2 py-1 font-mono text-[11.5px] leading-snug text-muted-foreground">
          {comment.code.replace(/\n$/, "")}
        </pre>
      )}
      {editing ? (
        <div className="mt-1.5">
          <CommentEditor
            initial={comment.text}
            code={hasCode ? comment.code : undefined}
            submitLabel="保存"
            onSave={save}
            onCancel={cancelEditing}
          />
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-1.5">
          {parts.map((p, i) =>
            p.kind === "text" ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed text, never reordered
              <p key={i} className="text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">
                {p.text}
              </p>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed text, never reordered
              <div key={i} className="overflow-hidden rounded border-l-2 border-git-add bg-chrome-hover">
                <div className="flex items-center justify-between gap-2 px-2 pt-1 text-[11.5px] text-muted-foreground">
                  <span>建议修改为</span>
                  {canApplySuggestion && (
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => applyCode(p.code)}
                      className="rounded px-1.5 py-0.5 text-[11px] font-medium text-git-add transition-colors hover:bg-git-add/15 disabled:opacity-40"
                    >
                      应用修改
                    </button>
                  )}
                </div>
                <pre className="overflow-x-auto px-2 pb-1.5 font-mono text-[12.5px] leading-snug text-foreground">
                  {p.code === "" ? "（删掉这几行）" : p.code}
                </pre>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

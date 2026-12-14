"use client";

import {
  Check,
  CheckCheck,
  ClipboardCopy,
  Copy,
  MessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Trash2,
} from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { CommentFileGroup, ReviewComment } from "../../comments-store";
import { CommentEditor } from "../comment-editor";
import { PROMPT_FORMATS } from "./constants";
import type { CommentsPanelProps } from "./types";
import { useService } from "./use-service";

const TAB_BTN =
  "flex h-6 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground";
const ROW_ACT =
  "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground";

/**
 * Worktree review comments panel: Pending (ready to copy as prompt), Sent
 * (awaiting verification after agent edits), and Resolved, plus general
 * worktree-wide comments and selectable prompt formats.
 */
export function CommentsPanel({ variant = "header" }: CommentsPanelProps) {
  const {
    total,
    pendingCount,
    sentCount,
    resolvedCount,
    activeTab,
    setTab,
    chosen,
    skipped,
    toggle,
    groups,
    rounds,
    addressedSentCount,
    open,
    onOpenChange,
    writingGeneral,
    setWritingGeneral,
    saveGeneral,
    promptFormat,
    setPromptFormat,
    copyPending,
    copySent,
    copyRound,
    copySingle,
    resolveAllSent,
    resolveRound,
    resolveAddressed,
    clearResolved,
    clearAll,
    markResolved,
    reopenPending,
    removeOne,
    showFile,
    showComment,
  } = useService();

  // In the global TitleBar, hide when there are no comments at all to keep the top bar quiet
  if (total === 0 && variant === "bar") return null;

  const triggerLabel =
    pendingCount > 0
      ? sentCount > 0
        ? `${pendingCount} 待发 · ${sentCount} 待验`
        : `${pendingCount} 条评论`
      : sentCount > 0
        ? `${sentCount} 条待验`
        : resolvedCount > 0
          ? `${resolvedCount} 已解决`
          : "备注";

  const triggerTone =
    pendingCount > 0
      ? "bg-signal-soft font-medium text-signal hover:bg-signal/20"
      : sentCount > 0
        ? "bg-caution-soft font-medium text-caution hover:bg-caution/20"
        : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground";

  const renderFileGroup = (f: CommentFileGroup, keyPrefix = "") => (
    <div key={`${keyPrefix}${f.path || "__general__"}`} className="px-1 py-1">
      {f.path ? (
        <button
          type="button"
          onClick={() => showFile(f.path)}
          className="w-full truncate rounded px-2 py-0.5 text-left font-mono text-[12px] text-foreground/80 hover:bg-chrome-hover"
          title={`查看 ${f.path}`}
        >
          {f.path}
        </button>
      ) : (
        <div className="px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground">全局意见</div>
      )}
      {f.comments.map((c: ReviewComment) => {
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
                onCheckedChange={() => toggle(c.id)}
                aria-label="复制时包含这条评论"
                className="mt-1.5"
              />
            )}
            <button
              type="button"
              onClick={() => showComment(c)}
              disabled={!c.path}
              className={cn(
                "flex min-w-0 flex-1 flex-col gap-0.5 px-1 py-1 text-left",
                !c.path && "cursor-default",
                activeTab === "pending" && skipped.has(c.id) && "opacity-55",
              )}
            >
              <span className="flex items-baseline gap-2 text-[13px]">
                <span className="w-12 shrink-0 text-[11.5px] text-muted-foreground tabular-nums">{loc}</span>
                <span className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap text-foreground">{c.text}</span>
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
                      已发于 <TimeLabel sec={Math.floor(c.sentAt / 1000)} />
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
                title="复制此条"
                aria-label="复制此条"
                onClick={() => void copySingle(c)}
                className={ROW_ACT}
              >
                <Copy className="size-3" />
              </button>
              {activeTab !== "resolved" ? (
                <button
                  type="button"
                  title="标记已解决"
                  aria-label="标记已解决"
                  onClick={() => markResolved(c.id)}
                  className={cn(ROW_ACT, linesAddressed ? "text-git-add hover:bg-git-add/15" : "hover:text-git-add")}
                >
                  <Check className="size-3" />
                </button>
              ) : (
                <button
                  type="button"
                  title="重开为待发"
                  aria-label="重开为待发"
                  onClick={() => reopenPending(c.id)}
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
                  onClick={() => reopenPending(c.id)}
                  className={ROW_ACT}
                >
                  <RotateCcw className="size-3" />
                </button>
              )}
              <button type="button" title="删除" aria-label="删除" onClick={() => removeOne(c.id)} className={ROW_ACT}>
                <Trash2 className="size-3" />
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={triggerLabel}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-lg tabular-nums transition-colors",
                variant === "bar" ? "h-7 px-2.5 text-[12px]" : "h-6.5 px-2 text-[12.5px]",
                triggerTone,
              )}
            >
              {total === 0 ? <MessageSquarePlus className="size-3.5" /> : <MessageSquare className="size-3.5" />}
              <span>{triggerLabel}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>管理评论、添加全局备注或复制提示词发给 agent</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-[27rem] p-0">
        <div className="flex items-center gap-1 border-b border-border/70 px-2.5 py-2">
          <button
            type="button"
            onClick={() => setTab("pending")}
            aria-pressed={activeTab === "pending"}
            className={cn(TAB_BTN, activeTab === "pending" && "bg-chrome-active font-medium text-foreground")}
          >
            待发
            {pendingCount > 0 && <span className="text-[11px] text-signal tabular-nums">{pendingCount}</span>}
          </button>
          <button
            type="button"
            onClick={() => setTab("sent")}
            aria-pressed={activeTab === "sent"}
            className={cn(TAB_BTN, activeTab === "sent" && "bg-chrome-active font-medium text-foreground")}
          >
            待验
            {sentCount > 0 && <span className="text-[11px] text-caution tabular-nums">{sentCount}</span>}
          </button>
          <button
            type="button"
            onClick={() => setTab("resolved")}
            aria-pressed={activeTab === "resolved"}
            className={cn(TAB_BTN, activeTab === "resolved" && "bg-chrome-active font-medium text-foreground")}
          >
            已解决
            {resolvedCount > 0 && <span className="text-[11px] text-git-add tabular-nums">{resolvedCount}</span>}
          </button>
          <div className="ml-auto flex items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[12px] text-muted-foreground"
                  onClick={() => {
                    setTab("pending");
                    setWritingGeneral(true);
                  }}
                >
                  <MessageSquarePlus className="size-3.5" />
                  全局意见
                </Button>
              </TooltipTrigger>
              <TooltipContent>添加不绑定具体文件的全局审阅意见</TooltipContent>
            </Tooltip>
            {total > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="删除全部评论"
                    className="size-6 text-muted-foreground"
                    onClick={clearAll}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>删除全部评论（可撤销）</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {writingGeneral && (
          <div className="border-b border-border/70 bg-chrome/40 px-3 py-2.5">
            <p className="mb-1.5 text-[11.5px] text-muted-foreground">添加全局意见（针对整个工作区）</p>
            <CommentEditor submitLabel="添加" onSave={saveGeneral} onCancel={() => setWritingGeneral(false)} />
          </div>
        )}

        <div className="max-h-80 overflow-y-auto py-1">
          {groups.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
              {activeTab === "pending"
                ? "没有待发评论。悬停代码行点击 + 或点右上角「全局意见」添加。"
                : activeTab === "sent"
                  ? "没有待验证的评论。复制提示词发给 agent 后会记录在这里。"
                  : "还没有已解决的评论。"}
            </div>
          ) : activeTab === "pending" ? (
            groups.map((f) => renderFileGroup(f))
          ) : (
            rounds.map((rg, idx) => (
              <div key={rg.round} className={cn(idx > 0 && "mt-1 border-t border-border/60 pt-1")}>
                <div className="flex items-center gap-1.5 px-3 py-1 text-[11.5px] text-muted-foreground">
                  <span className="font-medium text-foreground/85">
                    {rg.round > 0 ? `第 ${rg.round} 轮` : "较早发送"}
                  </span>
                  {rg.sentAt && <TimeLabel sec={Math.floor(rg.sentAt / 1000)} />}
                  <span className="tabular-nums">· {rg.comments.length} 条</span>
                  {activeTab === "sent" && rg.addressedCount > 0 && (
                    <span className="rounded bg-git-add/12 px-1 text-[10.5px] font-medium text-git-add tabular-nums">
                      {rg.addressedCount} 条已改
                    </span>
                  )}
                  {activeTab === "sent" && (
                    <span className="ml-auto flex items-center gap-0.5">
                      <button
                        type="button"
                        title="重新复制本轮"
                        aria-label="重新复制本轮"
                        onClick={() => void copyRound(rg.comments, rg.round)}
                        className={ROW_ACT}
                      >
                        <Copy className="size-3" />
                      </button>
                      <button
                        type="button"
                        title="解决本轮"
                        aria-label="解决本轮"
                        onClick={() => resolveRound(rg.comments, rg.round)}
                        className={cn(ROW_ACT, "hover:text-git-add")}
                      >
                        <CheckCheck className="size-3" />
                      </button>
                    </span>
                  )}
                </div>
                {rg.files.map((f) => renderFileGroup(f, `r${rg.round}:`))}
              </div>
            ))
          )}
        </div>

        {activeTab === "pending" && pendingCount > 0 && (
          <div className="space-y-1.5 border-t border-border/70 p-2">
            <div className="flex items-center justify-between px-0.5 text-[11.5px] text-muted-foreground">
              <span>提示词格式</span>
              <div className="flex items-center gap-0.5 rounded-md bg-chrome p-0.5">
                {PROMPT_FORMATS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    title={f.title}
                    aria-pressed={promptFormat === f.value}
                    onClick={() => setPromptFormat(f.value)}
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[11px] transition-colors",
                      promptFormat === f.value
                        ? "bg-island font-medium text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <Button
              className="h-8 w-full gap-1.5 text-[13px]"
              onClick={() => void copyPending()}
              disabled={chosen === 0}
            >
              <ClipboardCopy className="size-3.5" />
              {chosen === pendingCount ? "复制为提示词，发给 agent" : `复制勾选的 ${chosen} 条为提示词`}
            </Button>
          </div>
        )}

        {activeTab === "sent" && sentCount > 0 && (
          <div className="space-y-1.5 border-t border-border/70 p-2">
            {addressedSentCount > 0 && addressedSentCount < sentCount && (
              <Button
                size="sm"
                variant="secondary"
                className="h-7 w-full gap-1.5 text-[12px] text-git-add"
                onClick={resolveAddressed}
              >
                <Check className="size-3.5" />
                确认已改动的 {addressedSentCount} 条为已解决
              </Button>
            )}
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-8 flex-1 gap-1.5 text-[12.5px]"
                onClick={() => void copySent()}
              >
                <ClipboardCopy className="size-3.5" />
                重新复制 ({sentCount})
              </Button>
              <Button size="sm" className="h-8 flex-1 gap-1.5 text-[12.5px]" onClick={resolveAllSent}>
                <CheckCheck className="size-3.5" />
                全部标为已解决
              </Button>
            </div>
          </div>
        )}

        {activeTab === "resolved" && resolvedCount > 0 && (
          <div className="border-t border-border/70 p-2">
            <Button variant="outline" size="sm" className="h-8 w-full gap-1.5 text-[12.5px]" onClick={clearResolved}>
              <Trash2 className="size-3.5" />
              清空已解决 ({resolvedCount})
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

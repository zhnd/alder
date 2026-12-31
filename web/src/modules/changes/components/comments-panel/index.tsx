"use client";

import {
  Check,
  CheckCheck,
  ClipboardCopy,
  Copy,
  MessageSquare,
  MessageSquarePlus,
  PanelLeft,
  Trash2,
} from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { CommentEditor } from "../comment-editor";
import { CommentGroup, ROW_ACT } from "./comment-group";
import type { CommentsPanelProps } from "./types";
import { useService } from "./use-service";

const TAB_BTN =
  "flex h-6 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground";

/**
 * Worktree review comments panel: Pending (ready to copy as prompt), Sent
 * (awaiting verification after agent edits), and Resolved, plus general
 * worktree-wide comments. Renders either as a popover (`header` / `bar`) or
 * docked full-height inside the Changes sidebar (`docked`).
 */
export function CommentsPanel({ variant = "header" }: CommentsPanelProps) {
  const docked = variant === "docked";
  const {
    total,
    pendingCount,
    sentCount,
    resolvedCount,
    activeTab,
    setTab,
    chosen,
    allSelected,
    toggleSelectAll,
    skipped,
    toggle,
    groups,
    rounds,
    addressedSentCount,
    open,
    onOpenChange,
    writingGeneral,
    setWritingGeneral,
    editingId,
    startEdit,
    cancelEdit,
    saveEdit,
    isEditingAny,
    saveGeneral,
    dockInSidebar,
    copyPendingOnly,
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
  } = useService(docked);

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

  const groupProps = {
    activeTab,
    skipped,
    editingId,
    onStartEdit: startEdit,
    onCancelEdit: cancelEdit,
    onSaveEdit: saveEdit,
    onToggle: toggle,
    onShowFile: showFile,
    onShowComment: showComment,
    onCopySingle: (c: Parameters<typeof copySingle>[0]) => void copySingle(c),
    onMarkResolved: markResolved,
    onReopenPending: reopenPending,
    onRemoveOne: removeOne,
  };

  const body = (
    <div className={cn("flex min-h-0 flex-col", docked && "flex-1")}>
      <div className="flex shrink-0 items-center gap-1 border-b border-border/70 px-2.5 py-2">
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
                {!docked && "全局意见"}
              </Button>
            </TooltipTrigger>
            <TooltipContent>添加不绑定具体文件的全局审阅意见</TooltipContent>
          </Tooltip>
          {!docked && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="在侧栏中打开评论"
                  className="size-6 text-muted-foreground"
                  onClick={dockInSidebar}
                >
                  <PanelLeft className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>停靠到左侧栏，边看代码边逐条核验</TooltipContent>
            </Tooltip>
          )}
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
        <div className="shrink-0 border-b border-border/70 bg-chrome/40 px-3 py-2.5">
          <p className="mb-1.5 text-[11.5px] text-muted-foreground">添加全局意见（针对整个工作区）</p>
          <CommentEditor submitLabel="添加" onSave={saveGeneral} onCancel={() => setWritingGeneral(false)} />
        </div>
      )}

      <div className={cn("overflow-y-auto py-1", docked ? "min-h-0 flex-1" : "max-h-80")}>
        {groups.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
            {activeTab === "pending"
              ? "没有待发评论。悬停代码行点击 + 或添加全局意见。"
              : activeTab === "sent"
                ? "没有待验证的评论。点击「复制并转入待验」后，粘贴给 agent 改完即可在此核验。"
                : "还没有已解决的评论。"}
          </div>
        ) : activeTab === "pending" ? (
          groups.map((f) => <CommentGroup key={f.path || "__general__"} group={f} {...groupProps} />)
        ) : (
          rounds.map((rg, idx) => (
            <div key={rg.round} className={cn(idx > 0 && "mt-1 border-t border-border/60 pt-1")}>
              <div className="flex items-center gap-1.5 px-3 py-1 text-[11.5px] text-muted-foreground">
                <span className="font-medium text-foreground/85">
                  {rg.round > 0 ? `第 ${rg.round} 轮` : "较早批次"}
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
              {rg.files.map((f) => (
                <CommentGroup key={`r${rg.round}:${f.path || "__general__"}`} group={f} {...groupProps} />
              ))}
            </div>
          ))
        )}
      </div>

      {activeTab === "pending" && pendingCount > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-border/70 p-2">
          {pendingCount > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 shrink-0 px-2 text-[12px] text-muted-foreground"
              onClick={toggleSelectAll}
            >
              {allSelected ? "全不选" : "全选"}
            </Button>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 gap-1 px-2.5 text-[12.5px]"
                onClick={() => void copyPendingOnly()}
                disabled={chosen === 0}
              >
                <Copy className="size-3.5" />
                仅复制
              </Button>
            </TooltipTrigger>
            <TooltipContent>只复制到剪贴板，评论留在「待发」不变更状态</TooltipContent>
          </Tooltip>
          <Button
            className="h-8 flex-1 gap-1.5 text-[12.5px]"
            onClick={() => void copyPending()}
            disabled={chosen === 0}
          >
            <ClipboardCopy className="size-3.5" />
            {chosen === pendingCount ? `复制并转入待验 (${chosen})` : `复制勾选并转入待验 (${chosen}/${pendingCount})`}
          </Button>
        </div>
      )}

      {activeTab === "sent" && sentCount > 0 && (
        <div className="shrink-0 space-y-1.5 border-t border-border/70 p-2">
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
        <div className="shrink-0 border-t border-border/70 p-2">
          <Button variant="outline" size="sm" className="h-8 w-full gap-1.5 text-[12.5px]" onClick={clearResolved}>
            <Trash2 className="size-3.5" />
            清空已解决 ({resolvedCount})
          </Button>
        </div>
      )}
    </div>
  );

  if (docked) return body;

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
              <MessageSquare className="size-3.5" />
              <span>{triggerLabel}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>管理评论、添加全局备注或复制提示词发给 agent</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        className="w-[27rem] p-0"
        onEscapeKeyDown={(e) => {
          // Esc inside an open CommentEditor only cancels that editor instead of dismissing the whole Popover
          if (isEditingAny) e.preventDefault();
        }}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}

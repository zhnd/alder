"use client";

import { ArrowDown, ArrowUp, Copy, GitCompareArrows, Undo2, X } from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { Props } from "./types";
import { useService } from "./use-service";

const KIND_META = {
  add: { label: "新增", cls: "bg-git-add/15 text-git-add" },
  del: { label: "已删除", cls: "bg-git-del/15 text-git-del" },
  mod: { label: "已修改", cls: "bg-git-mod/15 text-git-mod" },
} as const;

const BTN =
  "flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-35";

/**
 * WebStorm-style inline micro-diff popup anchored to a clicked Git gutter bar in source view.
 * Shows the previous HEAD lines, steps between hunks, copies old lines, reverts the hunk safely,
 * or opens the full diff view without leaving reading flow.
 */
export function GutterDiffPopover(props: Props) {
  const { onOpenFullDiff, onClose } = props;
  const { loading, error, idx, total, kind, oldSnippet, canRevert, reverting, copyOld, revert, step, top } =
    useService(props);
  const badge = KIND_META[kind];

  return (
    <div
      data-gutter-diff-popover=""
      role="dialog"
      aria-label="改动详情"
      style={{ top }}
      className="absolute right-6 left-14 z-30 max-w-2xl overflow-hidden rounded-xl border border-border/90 bg-popover shadow-lg ring-1 ring-foreground/[0.04]"
    >
      <div className="flex h-8 items-center gap-1.5 border-b border-border/70 bg-chrome/60 px-2.5 text-[12px]">
        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", badge.cls)}>{badge.label}</span>
        <span className="text-muted-foreground tabular-nums">
          {idx + 1} / {total}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          {total > 1 && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" aria-label="上一处改动" onClick={() => step(-1)} className={BTN}>
                    <ArrowUp className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>上一处改动</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" aria-label="下一处改动" onClick={() => step(1)} className={BTN}>
                    <ArrowDown className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>下一处改动</TooltipContent>
              </Tooltip>
            </>
          )}
          {oldSnippet && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="复制旧代码" onClick={() => void copyOld()} className={BTN}>
                  <Copy className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>复制 HEAD 原代码</TooltipContent>
            </Tooltip>
          )}
          {canRevert && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="还原此处改动"
                  disabled={reverting}
                  onClick={() => void revert()}
                  className={BTN}
                >
                  <Undo2 className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>还原此处改动（可撤销）</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="查看完整差异" onClick={onOpenFullDiff} className={BTN}>
                <GitCompareArrows className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>切换到完整 Diff 视图</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="关闭" onClick={onClose} className={BTN}>
                <X className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>关闭 (Esc)</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div className="max-h-52 overflow-auto bg-code-bg p-2 font-mono text-[12.5px] leading-5">
        {loading ? (
          <p className="px-1.5 py-1 font-sans text-muted-foreground">正在加载 HEAD 原内容…</p>
        ) : error ? (
          <p className="px-1.5 py-1 font-sans text-destructive">读取差异失败：{error.message}</p>
        ) : oldSnippet ? (
          <pre className="m-0 rounded-md bg-git-del/10 px-2.5 py-1.5 whitespace-pre text-foreground/90">
            {oldSnippet.replace(/\n$/, "")}
          </pre>
        ) : (
          <p className="px-1.5 py-1 font-sans text-muted-foreground">新增内容（HEAD 中不存在对应旧代码）</p>
        )}
      </div>
    </div>
  );
}

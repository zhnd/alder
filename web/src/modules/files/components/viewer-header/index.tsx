"use client";

import {
  Check,
  ChevronRight,
  Copy,
  History,
  MoreHorizontal,
  SquareArrowOutUpRight,
  UserRound,
  WrapText,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { Crumb } from "../crumb";
import { IconAction } from "../icon-action";
import type { Props } from "./types";
import { useService } from "./use-service";

export function ViewerHeader(props: Props) {
  const {
    worktree,
    path,
    line,
    lines,
    hideBlame,
    hideWrap,
    wrapDisabledReason,
    leading,
    modeSwitch,
    primary,
    compactActions,
    moreMenu,
    moreActive,
    children,
  } = props;
  const {
    editor,
    reveal,
    openFile,
    showFileHistory,
    lineHistory,
    git,
    wrap,
    blame,
    toggleWrap,
    toggleBlame,
    parts,
    copied,
    copyLabel,
    copy,
  } = useService(props);
  return (
    <div
      className={cn(
        "@container flex min-w-0 shrink-0 items-center gap-1 overflow-hidden border-b border-border/70 px-3",
        primary ? "h-11" : "h-10",
      )}
    >
      {leading && (
        <>
          {leading}
          <span className="mx-1 h-3.5 w-px shrink-0 bg-border/70" aria-hidden />
        </>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        <nav aria-label="文件路径" className="flex min-w-0 items-center overflow-hidden text-[13px]">
          {parts.map((part, i) => {
            const last = i === parts.length - 1;
            const current = parts.slice(0, i + 1).join("/");
            return (
              <span
                key={current}
                className={cn(
                  "flex min-w-0 items-center",
                  last ? "max-w-[18rem] shrink sm:max-w-[26rem]" : "shrink truncate",
                )}
              >
                <Crumb
                  worktree={worktree}
                  dir={parts.slice(0, i).join("/")}
                  label={part}
                  current={current}
                  last={last}
                  onReveal={reveal}
                  onOpen={(p) => openFile(p)}
                />
                {!last && <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" />}
              </span>
            );
          })}
        </nav>
        <IconAction label={copyLabel} onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </IconAction>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {children}
        {lines && git && (
          <button
            type="button"
            onClick={() => lineHistory(path, lines.start, lines.end)}
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            title="哪些提交改过这几行（git log -L）"
          >
            <History className="size-3.5 shrink-0" />
            <span className="hidden @[640px]:inline">选中行的历史</span>
          </button>
        )}
        {!hideBlame && git && (
          <IconAction label="逐行追溯" keys="⌥B" pressed={blame} onClick={toggleBlame}>
            <UserRound className="size-3.5" />
          </IconAction>
        )}
        {compactActions ? (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="更多视图操作"
                    className="relative size-6.5 text-muted-foreground hover:text-foreground"
                  >
                    <MoreHorizontal className="size-3.5" />
                    {(moreActive || wrap) && (
                      <span className="absolute top-1 right-1 size-1.5 rounded-full bg-signal" aria-hidden />
                    )}
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>更多选项（空白、换行、历史、外部编辑器）</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-52">
              {moreMenu}
              {!hideWrap && (
                <DropdownMenuCheckboxItem checked={wrap} disabled={!!wrapDisabledReason} onCheckedChange={toggleWrap}>
                  自动换行
                  <span className="ml-auto text-[11px] text-muted-foreground">⌥Z</span>
                </DropdownMenuCheckboxItem>
              )}
              {(moreMenu || !hideWrap) && (git || editor) && <DropdownMenuSeparator />}
              {git && (
                <DropdownMenuItem onSelect={() => showFileHistory(path)}>
                  <History className="size-3.5 text-muted-foreground" />
                  查看文件历史
                </DropdownMenuItem>
              )}
              {editor && (
                <DropdownMenuItem onSelect={() => editor.open(`${worktree}/${path}`, line)}>
                  <SquareArrowOutUpRight className="size-3.5 text-muted-foreground" />
                  {editor.label}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <>
            {git && (
              <IconAction label="文件历史" onClick={() => showFileHistory(path)}>
                <History className="size-3.5" />
              </IconAction>
            )}
            {!hideWrap && (
              <IconAction
                label={wrapDisabledReason ?? "自动换行"}
                keys="⌥Z"
                pressed={wrap}
                disabled={!!wrapDisabledReason}
                onClick={toggleWrap}
              >
                <WrapText className="size-3.5" />
              </IconAction>
            )}
            {editor && (
              <IconAction label={editor.label} onClick={() => editor.open(`${worktree}/${path}`, line)}>
                <SquareArrowOutUpRight className="size-3.5" />
              </IconAction>
            )}
          </>
        )}
        {modeSwitch}
      </div>
    </div>
  );
}

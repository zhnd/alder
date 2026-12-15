"use client";

import { Pause, Play } from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CommentsPanel } from "@/modules/changes/components/comments-panel";

import { ConnectionWarning } from "../connection-warning";
import { ProjectPicker } from "../project-picker";
import { WorktreeSwitcher } from "../worktree-switcher";
import { WorktreeTabs } from "../worktree-tabs";
import { useService } from "./use-service";

/**
 * The top bar: a compact project switcher, then the shown project's open
 * worktrees and switcher, ahead / behind the upstream, and, at the end,
 * pending review comments (when outside Changes), the contextual live-update
 * pause/resume toggle and the connection warning.
 */
export function TitleBar() {
  const {
    project,
    worktree,
    onWorktree,
    upstream,
    found,
    git,
    paused,
    pausedLabel,
    pause,
    resume,
    showPauseButton,
    showCommentsInBar,
  } = useService();
  return (
    <header className="title-bar flex h-12 shrink-0 items-center gap-1 px-3" data-tauri-drag-region="deep">
      <ProjectPicker />
      {project && found && git && (
        <>
          <span className="mx-1.5 h-4 w-px shrink-0 bg-border/80" aria-hidden />
          <WorktreeTabs project={project} />
          <WorktreeSwitcher project={project} worktree={worktree} onWorktree={onWorktree} />
          {upstream && (upstream.ahead > 0 || upstream.behind > 0) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="shrink-0 cursor-default px-1 font-mono text-[12px] text-muted-foreground tabular-nums">
                  {upstream.ahead > 0 && <span className="text-foreground">↑{upstream.ahead}</span>}{" "}
                  {upstream.behind > 0 && <span className="text-foreground">↓{upstream.behind}</span>}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                相对 {upstream.upstream}：{upstream.ahead} 个提交未推送，{upstream.behind} 个提交未拉取
              </TooltipContent>
            </Tooltip>
          )}
        </>
      )}
      <div className="title-bar-spacer min-w-4 flex-1" />
      <div className="flex shrink-0 items-center gap-1.5">
        {showCommentsInBar && <CommentsPanel variant="bar" />}
        {showPauseButton &&
          (paused ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={resume}
                  className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-signal-soft px-2.5 text-[12.5px] font-medium text-signal hover:bg-signal/20"
                >
                  <Play className="size-3" />
                  {pausedLabel}
                </button>
              </TooltipTrigger>
              <TooltipContent>继续实时更新，显示暂停期间的改动</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="暂停实时更新"
                  onClick={pause}
                  className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground"
                >
                  <Pause className="size-3" />
                  <span>暂停更新</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>暂停实时更新（冻结当前视图以便安心阅读）</TooltipContent>
            </Tooltip>
          ))}
        <ConnectionWarning />
      </div>
    </header>
  );
}

"use client";

import { ArrowDownToLine, LoaderCircle } from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { useService } from "./use-service";

/**
 * The next version, at the foot of the activity bar (VS Code marks its
 * gear): faint while it downloads, marked once ready, and clicking it then
 * restarts into it. Left alone, it is installed when the app quits.
 */
export function UpdateButton() {
  const { update, restarting, restart } = useService();
  if (update.state === "idle") return null;
  const ready = update.state === "ready";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={ready ? `重启以更新到 Alder ${update.version}` : `正在下载 Alder ${update.version}`}
          disabled={!ready || restarting}
          onClick={restart}
          className={cn(
            "relative flex size-10 items-center justify-center rounded-xl text-muted-foreground transition-colors",
            ready && "text-foreground hover:bg-chrome-hover",
          )}
        >
          {restarting ? (
            <LoaderCircle className="size-[21px] animate-spin stroke-[1.5]" />
          ) : (
            <ArrowDownToLine className={cn("size-[21px] stroke-[1.5]", !ready && "animate-pulse")} />
          )}
          {ready && !restarting && (
            <span className="absolute top-1 right-1 size-2 rounded-full bg-signal ring-2 ring-canvas" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" className="flex flex-col items-start gap-0.5">
        {ready ? (
          <>
            <span>重启以更新到 Alder {update.version}</span>
            <span className="text-[11.5px] opacity-70">当前 {update.current}，不重启的话退出时自动安装</span>
          </>
        ) : (
          <span>正在下载 Alder {update.version}…</span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

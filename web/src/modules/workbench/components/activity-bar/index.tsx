"use client";

import { Settings } from "lucide-react";
import Link from "next/link";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { UpdateButton } from "../update-button";
import { useService } from "./use-service";

/**
 * The views, as links to their routes (Next.js prefetches them); switching
 * view replaces the history entry. The active view's icon hides or shows the
 * side bar instead (VS Code). A plain folder lists only the views that
 * need no git. The next version, once the app has it, sits
 * at the foot.
 */
export function ActivityBar() {
  const { views, pathname, changeCount, click, openSettings } = useService();
  return (
    <nav aria-label="视图" className="flex w-14 shrink-0 flex-col items-center gap-2 pt-1 pb-1">
      {views.map(({ route, label, icon: Icon }) => {
        const active = route === pathname;
        return (
          <Tooltip key={route}>
            <TooltipTrigger asChild>
              <Link
                href={route}
                replace
                scroll={false}
                aria-label={label}
                aria-current={active}
                onClick={(e) => click(e, active)}
                className={cn(
                  "relative flex size-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground",
                  active && "bg-chrome-active text-foreground hover:bg-chrome-active",
                )}
              >
                <Icon className="size-[21px] stroke-[1.5]" />
                {route === "/changes" && changeCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-4 rounded-full bg-signal-strong px-1 text-center text-[10px] leading-4 font-semibold text-signal-strong-foreground tabular-nums ring-2 ring-canvas">
                    {changeCount > 99 ? "99+" : changeCount}
                  </span>
                )}
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        );
      })}
      <div className="mt-auto flex flex-col items-center gap-1.5">
        <UpdateButton />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="设置"
              onClick={() => openSettings()}
              className="flex size-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground"
            >
              <Settings className="size-[19px] stroke-[1.5]" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">设置</TooltipContent>
        </Tooltip>
      </div>
    </nav>
  );
}

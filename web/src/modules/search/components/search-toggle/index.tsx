"use client";

import { InputGroupButton } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { SearchToggleProps } from "./types";

/** One search option (case, whole word, regex) as a pressed/unpressed button. */
export function SearchToggle({ flag, icon: Icon, label, pressed, onToggle }: SearchToggleProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <InputGroupButton
          size="icon-xs"
          aria-label={label}
          aria-pressed={pressed}
          onClick={() => onToggle(flag)}
          className={cn(
            "text-muted-foreground",
            pressed && "bg-signal-soft text-signal hover:bg-signal/20 hover:text-signal",
          )}
        >
          <Icon className="size-4" />
        </InputGroupButton>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

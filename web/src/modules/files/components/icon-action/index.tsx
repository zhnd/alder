import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { Props } from "./types";

export function IconAction({ label, pressed, disabled, onClick, children }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* span keeps the tooltip reachable even when the button is disabled */}
        <span className="inline-flex">
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-pressed={disabled ? false : pressed}
            disabled={disabled}
            onClick={onClick}
            className={cn("size-6 text-muted-foreground", pressed && !disabled && "bg-chrome-active text-foreground")}
          >
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

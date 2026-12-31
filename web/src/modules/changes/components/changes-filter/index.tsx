"use client";

import { Search, X } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { SEARCH_FIELD } from "@/lib/styles";
import { cn } from "@/lib/utils";

import type { ChangesFilterProps } from "./types";
import { useService } from "./use-service";

/** Debounced path filter for the Changes side bar. */
export function ChangesFilter(props: ChangesFilterProps) {
  const { text, onTextChange, clear } = useService(props);
  return (
    <div className="px-2.5 pb-2">
      <InputGroup className={cn(SEARCH_FIELD, "h-8")}>
        <InputGroupAddon>
          <Search className="size-3.5" />
        </InputGroupAddon>
        <InputGroupInput
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              if (text) clear();
              else e.currentTarget.blur();
            }
          }}
          placeholder="筛选改动文件"
          aria-label="筛选改动文件"
          className="text-[13px]"
        />
        {text && (
          <InputGroupAddon align="inline-end" className="pr-1">
            <button
              type="button"
              aria-label="清空筛选"
              onClick={clear}
              className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}

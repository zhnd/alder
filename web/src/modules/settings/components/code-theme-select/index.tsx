"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { CodeThemeSelectProps } from "./types";

/** Dropdown for choosing a light or dark syntax highlighting theme, with palette swatches. */
export function CodeThemeSelect({ label, value, options, defaultId, onChange }: CodeThemeSelectProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="w-56 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end" className="max-h-72">
        {options.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            <span
              aria-hidden
              className="inline-flex shrink-0 items-center gap-[3px] rounded border border-foreground/15 px-1.5 py-1"
              style={{ backgroundColor: t.bg }}
            >
              <span className="size-1.5 rounded-full" style={{ backgroundColor: t.swatches[0] }} />
              <span className="size-1.5 rounded-full" style={{ backgroundColor: t.swatches[1] }} />
              <span className="size-1.5 rounded-full" style={{ backgroundColor: t.swatches[2] }} />
              <span className="size-1.5 rounded-full" style={{ backgroundColor: t.swatches[3] }} />
            </span>
            <span className="truncate">{t.label}</span>
            {t.id === defaultId && <span className="text-[11.5px] text-muted-foreground">默认</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

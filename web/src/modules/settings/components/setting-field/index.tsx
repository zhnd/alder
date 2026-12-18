"use client";

import { Segmented } from "@/components/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import { SettingRow } from "../setting-row";
import type { SettingFieldItem } from "./types";

export type { SettingFieldGroup, SettingFieldItem } from "./types";

/** Renders one declarative setting field (segmented, switch, or select) inside a SettingRow. */
export function SettingField({ item }: { item: SettingFieldItem }) {
  const htmlFor = item.kind === "switch" ? item.id : undefined;
  return (
    <SettingRow label={item.label} description={item.description} htmlFor={htmlFor}>
      {item.kind === "segmented" ? (
        <Segmented label={item.label} value={item.value} options={item.options} onChange={item.onChange} />
      ) : item.kind === "switch" ? (
        <Switch id={item.id} checked={item.checked} onCheckedChange={item.onChange} />
      ) : (
        <Select value={item.value} onValueChange={item.onChange}>
          <SelectTrigger aria-label={item.label} className={cn("text-[13px]", item.triggerClassName)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {item.options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingRow>
  );
}

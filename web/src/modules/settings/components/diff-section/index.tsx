"use client";

import { cn } from "@/lib/utils";

import { SettingField } from "../setting-field";
import { SettingsSection } from "../settings-section";
import { useService } from "./use-service";

export function DiffSection() {
  const { groups, indicators, inline } = useService();
  const showBars = indicators === "bars";
  const showInline = inline !== "none";
  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-xl border border-border/70 bg-muted/20 px-4 py-3">
        <div className="mb-2 text-[12px] text-muted-foreground">实时预览</div>
        <div className="overflow-hidden rounded-md border border-border/70 bg-background font-mono text-[12.5px] leading-6">
          <div className="flex items-center px-2.5 text-muted-foreground/80">
            <span className="w-6 shrink-0 text-right text-[11px] tabular-nums">12</span>
            <span className="w-4 shrink-0" />
            <span className="truncate">{"export function openFile(path: string) {"}</span>
          </div>
          <div
            className={cn(
              "flex items-center bg-git-del/12 px-2.5 text-foreground",
              showBars && "border-l-2 border-git-del pl-2",
            )}
          >
            <span className="w-6 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">13</span>
            <span className="w-4 shrink-0 text-center text-git-del">{showBars ? "" : "−"}</span>
            <span className="truncate">
              {"  return navigate({ path, source: "}
              <span className={cn(showInline && "rounded-[2px] bg-git-del/25 px-0.5")}>null</span>
              {" });"}
            </span>
          </div>
          <div
            className={cn(
              "flex items-center bg-git-add/12 px-2.5 text-foreground",
              showBars && "border-l-2 border-git-add pl-2",
            )}
          >
            <span className="w-6 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">13</span>
            <span className="w-4 shrink-0 text-center text-git-add">{showBars ? "" : "+"}</span>
            <span className="truncate">
              {"  return navigate({ path, source: "}
              <span className={cn(showInline && "rounded-[2px] bg-git-add/25 px-0.5")}>&quot;1&quot;</span>
              {" });"}
            </span>
          </div>
        </div>
      </div>
      {groups.map((group) => (
        <SettingsSection key={group.title} title={group.title}>
          {group.items.map((item) => (
            <SettingField key={item.id} item={item} />
          ))}
        </SettingsSection>
      ))}
    </div>
  );
}

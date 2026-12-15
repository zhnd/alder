"use client";

import { Kbd, KbdGroup } from "@/components/ui/kbd";

import { SettingsSection } from "../settings-section";
import { displayKey, SHORTCUT_GROUPS } from "./constants";

function KeyCaps({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  return (
    <KbdGroup>
      {keys.map((k) => (
        <Kbd key={k}>{displayKey(k, mac)}</Kbd>
      ))}
    </KbdGroup>
  );
}

/** Quiet read-only shortcut reference inside Settings (⌘,). */
export function ShortcutsSection() {
  const mac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
  return (
    <SettingsSection title="快捷键">
      <div className="space-y-5 pt-2">
        {SHORTCUT_GROUPS.map((group) => (
          <div key={group.title}>
            <h3 className="mb-1.5 text-[12px] font-medium text-muted-foreground">{group.title}</h3>
            <div className="divide-y divide-border/60">
              {group.items.map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-4 py-2 text-[13px]">
                  <span className="min-w-0 text-foreground/85">{item.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <KeyCaps keys={item.keys} mac={mac} />
                    {item.alt && (
                      <>
                        <span className="text-[11.5px] text-muted-foreground">/</span>
                        <KeyCaps keys={item.alt} mac={mac} />
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SettingsSection>
  );
}

"use client";

import { Kbd, KbdGroup } from "@/components/ui/kbd";

import { SettingsSection } from "../settings-section";
import { displayKey, SHORTCUT_GROUPS } from "./constants";

function KeyCaps({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  return (
    <KbdGroup>
      {keys.map((k, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed shortcut keycap sequence
        <Kbd key={`${k}-${idx}`}>{displayKey(k, mac)}</Kbd>
      ))}
    </KbdGroup>
  );
}

/** Quiet read-only shortcut reference inside Settings (⌘,). */
export function ShortcutsSection() {
  const mac = typeof document === "undefined" || document.documentElement.dataset.platform === "macos";
  return (
    <div className="space-y-6">
      {SHORTCUT_GROUPS.map((group) => (
        <SettingsSection key={group.title} title={group.title}>
          {group.items.map((item) => {
            const primary = !mac && item.winKeys ? item.winKeys : item.keys;
            const secondary = !mac && item.winAlt ? item.winAlt : item.alt;
            return (
              <div key={item.label} className="flex items-center justify-between gap-4 px-4 py-2.5 text-[13px]">
                <span className="min-w-0 text-foreground/90">{item.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <KeyCaps keys={primary} mac={mac} />
                  {secondary && (
                    <>
                      <span className="text-[11.5px] text-muted-foreground">/</span>
                      <KeyCaps keys={secondary} mac={mac} />
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </SettingsSection>
      ))}
    </div>
  );
}

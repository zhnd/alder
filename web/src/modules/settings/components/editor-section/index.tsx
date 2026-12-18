"use client";

import { SettingField } from "../setting-field";
import { SettingsSection } from "../settings-section";
import { useService } from "./use-service";

export function EditorSection() {
  const { groups } = useService();
  return (
    <div className="space-y-6">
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

"use client";

import { CodeThemeSelect } from "../code-theme-select";
import { ResetButton } from "../reset-button";
import { SettingField } from "../setting-field";
import { SettingRow } from "../setting-row";
import { SettingsSection } from "../settings-section";
import { SyntaxPreview } from "../syntax-preview";
import { useService } from "./use-service";

export function AppearanceSection() {
  const { generalItems, codeThemeItems, codeThemeChanged, onResetCodeThemes, previewMode, onPreviewMode } =
    useService();
  return (
    <div className="space-y-6">
      <SettingsSection title="通用">
        {generalItems.map((item) => (
          <SettingField key={item.id} item={item} />
        ))}
      </SettingsSection>
      <SettingsSection title="代码高亮" action={<ResetButton show={codeThemeChanged} onClick={onResetCodeThemes} />}>
        {codeThemeItems.map((item) => (
          <SettingRow key={item.id} label={item.label} description={item.description}>
            <CodeThemeSelect
              label={item.label}
              value={item.value}
              options={item.options}
              defaultId={item.defaultId}
              onChange={item.onChange}
            />
          </SettingRow>
        ))}
        <SyntaxPreview mode={previewMode} onMode={onPreviewMode} />
      </SettingsSection>
    </div>
  );
}

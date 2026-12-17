"use client";

import { Segmented } from "@/components/segmented";

import { THEME_OPTIONS } from "../../constants";
import { CodeThemeSelect } from "../code-theme-select";
import { ResetButton } from "../reset-button";
import { SettingRow } from "../setting-row";
import { SettingsSection } from "../settings-section";
import { SyntaxPreview } from "../syntax-preview";
import { useService } from "./use-service";

export function AppearanceSection() {
  const {
    theme,
    onTheme,
    timeFormat,
    timeOptions,
    timeExample,
    onTimeFormat,
    codeThemeLight,
    codeThemeDark,
    lightThemes,
    darkThemes,
    defaultLightId,
    defaultDarkId,
    codeThemeChanged,
    onCodeThemeLight,
    onCodeThemeDark,
    onResetCodeThemes,
    previewMode,
    onPreviewMode,
  } = useService();
  return (
    <div className="space-y-9">
      <SettingsSection title="外观">
        <SettingRow label="主题" description="界面和代码高亮一起切换；跟随系统时随系统的浅色 / 深色模式变化">
          <Segmented label="主题" value={theme} options={THEME_OPTIONS} onChange={onTheme} />
        </SettingRow>
        <SettingRow
          label="时间显示"
          description={`提交、分支、追溯里的时间，如「${timeExample}」；悬停时显示另一种写法`}
        >
          <Segmented label="时间显示" value={timeFormat} options={timeOptions} onChange={onTimeFormat} />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="代码高亮" action={<ResetButton show={codeThemeChanged} onClick={onResetCodeThemes} />}>
        <SettingRow label="浅色代码主题" description="浅色模式下代码、差异和 Markdown 代码块的配色">
          <CodeThemeSelect
            label="浅色代码主题"
            value={codeThemeLight}
            options={lightThemes}
            defaultId={defaultLightId}
            onChange={onCodeThemeLight}
          />
        </SettingRow>
        <SettingRow label="深色代码主题" description="深色模式下代码、差异和 Markdown 代码块的配色">
          <CodeThemeSelect
            label="深色代码主题"
            value={codeThemeDark}
            options={darkThemes}
            defaultId={defaultDarkId}
            onChange={onCodeThemeDark}
          />
        </SettingRow>
        <SyntaxPreview mode={previewMode} onMode={onPreviewMode} />
      </SettingsSection>
    </div>
  );
}

import { useTheme } from "next-themes";
import { useState } from "react";

import {
  CODE_DARK_THEMES,
  CODE_LIGHT_THEMES,
  CODE_THEME_DEFAULTS,
  type CodeDarkThemeId,
  type CodeLightThemeId,
  codeThemesDiffer,
  resolveDarkTheme,
  resolveLightTheme,
} from "@/lib/code-themes";
import { usePreferences } from "@/lib/state/preferences";
import { THEMES, type ThemeSetting } from "@/lib/theme";
import { formatTime, type TimeFormat } from "@/lib/time";

import { THEME_OPTIONS, TIME_OPTIONS } from "../../constants";
import type { SettingFieldItem } from "../setting-field";

export function useService() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const timeFormat = usePreferences((s) => s.timeFormat);
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  const set = usePreferences((s) => s.set);
  const resetCodeThemes = usePreferences((s) => s.resetCodeThemes);
  const [previewOverride, setPreviewOverride] = useState<"light" | "dark" | null>(null);

  const resolvedMode: "light" | "dark" = resolvedTheme === "dark" ? "dark" : "light";
  const previewMode = previewOverride ?? resolvedMode;
  const lightId = resolveLightTheme(codeThemeLight).id;
  const darkId = resolveDarkTheme(codeThemeDark).id;

  // an example per format, three days back
  const sample = Math.floor(Date.now() / 1000) - 3 * 86400 - 3600;
  const timeExample = formatTime(sample, timeFormat);

  const generalItems: readonly SettingFieldItem[] = [
    {
      id: "theme",
      kind: "segmented",
      label: "主题",
      description: "界面和代码高亮一起切换；跟随系统时随系统的浅色 / 深色模式变化",
      value: THEMES.includes(theme as ThemeSetting) ? (theme as ThemeSetting) : "system",
      options: THEME_OPTIONS,
      onChange: (v) => {
        setTheme(v);
        setPreviewOverride(null);
      },
    },
    {
      id: "time-format",
      kind: "segmented",
      label: "时间显示",
      description: `提交、分支、追溯里的时间，如「${timeExample}」；悬停时显示另一种写法`,
      value: timeFormat,
      options: TIME_OPTIONS,
      onChange: (v) => set("timeFormat", v as TimeFormat),
    },
  ];

  const codeThemeItems = [
    {
      id: "code-theme-light",
      label: "浅色代码主题",
      description: "浅色模式下代码、差异和 Markdown 代码块的配色",
      value: lightId,
      options: CODE_LIGHT_THEMES,
      defaultId: CODE_THEME_DEFAULTS.codeThemeLight,
      onChange: (v: string) => {
        set("codeThemeLight", v as CodeLightThemeId);
        setPreviewOverride("light");
      },
    },
    {
      id: "code-theme-dark",
      label: "深色代码主题",
      description: "深色模式下代码、差异和 Markdown 代码块的配色",
      value: darkId,
      options: CODE_DARK_THEMES,
      defaultId: CODE_THEME_DEFAULTS.codeThemeDark,
      onChange: (v: string) => {
        set("codeThemeDark", v as CodeDarkThemeId);
        setPreviewOverride("dark");
      },
    },
  ] as const;

  return {
    generalItems,
    codeThemeItems,
    codeThemeChanged: codeThemesDiffer({ codeThemeLight, codeThemeDark }),
    onResetCodeThemes: resetCodeThemes,
    previewMode,
    onPreviewMode: setPreviewOverride,
  };
}

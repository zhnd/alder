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

import { TIME_OPTIONS } from "../../constants";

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
  return {
    theme: THEMES.includes(theme as ThemeSetting) ? (theme as ThemeSetting) : "system",
    onTheme: (v: string) => {
      setTheme(v);
      setPreviewOverride(null);
    },
    timeFormat,
    timeOptions: TIME_OPTIONS,
    timeExample: formatTime(sample, timeFormat),
    onTimeFormat: (v: string) => set("timeFormat", v as TimeFormat),
    codeThemeLight: lightId,
    codeThemeDark: darkId,
    lightThemes: CODE_LIGHT_THEMES,
    darkThemes: CODE_DARK_THEMES,
    defaultLightId: CODE_THEME_DEFAULTS.codeThemeLight,
    defaultDarkId: CODE_THEME_DEFAULTS.codeThemeDark,
    codeThemeChanged: codeThemesDiffer({ codeThemeLight, codeThemeDark }),
    onCodeThemeLight: (v: string) => {
      set("codeThemeLight", v as CodeLightThemeId);
      setPreviewOverride("light");
    },
    onCodeThemeDark: (v: string) => {
      set("codeThemeDark", v as CodeDarkThemeId);
      setPreviewOverride("dark");
    },
    onResetCodeThemes: resetCodeThemes,
    previewMode,
    onPreviewMode: setPreviewOverride,
  };
}

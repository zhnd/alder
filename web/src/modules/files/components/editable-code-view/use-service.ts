import { resolveCodeThemePair } from "@/lib/code-themes";
import { usePreferences } from "@/lib/state/preferences";

export function useService() {
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  return {
    theme: resolveCodeThemePair({ codeThemeLight, codeThemeDark }),
  };
}

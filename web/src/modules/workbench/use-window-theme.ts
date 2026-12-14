import { getCurrentWindow } from "@tauri-apps/api/window";
import { useTheme } from "next-themes";
import { useEffect } from "react";

import { api } from "@/api";

/**
 * Give the window and app icon the page's theme, so what the system draws
 * (the window buttons, scroll bars, menus, dialogs, and Dock / taskbar icon)
 * matches it: the system's, or the one the settings fix.
 */
export function useWindowTheme() {
  const { theme, resolvedTheme } = useTheme();
  useEffect(() => {
    void getCurrentWindow().setTheme(theme === "light" || theme === "dark" ? theme : null);
  }, [theme]);
  useEffect(() => {
    if (resolvedTheme === "light" || resolvedTheme === "dark") {
      void api.setAppIcon(resolvedTheme === "dark");
    }
  }, [resolvedTheme]);
}

import { disposeHighlighter } from "@pierre/diffs";
import { useEffect } from "react";

import { resolveCodeThemePair } from "@/lib/code-themes";
import { usePreferences } from "@/lib/state/preferences";

/** Release `@pierre/diffs`' secondary highlighter once no editor has been mounted for 45 s. */
const IDLE_DISPOSE_MS = 45_000;
let mountedEditors = 0;
let disposeTimer: ReturnType<typeof setTimeout> | undefined;

export function useService() {
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);

  useEffect(() => {
    mountedEditors += 1;
    if (disposeTimer !== undefined) {
      clearTimeout(disposeTimer);
      disposeTimer = undefined;
    }
    return () => {
      mountedEditors = Math.max(0, mountedEditors - 1);
      if (mountedEditors === 0) {
        disposeTimer = setTimeout(() => {
          disposeTimer = undefined;
          if (mountedEditors === 0) disposeHighlighter();
        }, IDLE_DISPOSE_MS);
      }
    };
  }, []);

  return {
    theme: resolveCodeThemePair({ codeThemeLight, codeThemeDark }),
  };
}

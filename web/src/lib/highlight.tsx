"use client";

import type { ThemeTypes } from "@pierre/diffs";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect } from "react";

import { usePreferences } from "./state/preferences";
import { applySyntaxPalette } from "./syntax";

/**
 * Highlighting backend used by the lazy-loaded `@pierre/diffs` edit surface
 * (`EditableCodeView`). All read-only views use `@/lib/syntax` (`ViewportTokenizer`
 * + 75-slot CSS palette) with zero Web Workers and zero HAST caches.
 */
export const HIGHLIGHTER = "highlights" as const;

/**
 * Inside the lazy edit view (its shadow root): changed lines mix their tint with
 * the settings' strength (`--alder-tint-*` on <html>, globals.css) instead of
 * the library's fixed amounts.
 */
const TINT_CSS = `
[data-background] [data-line], [data-background] [data-no-newline] {
  --mix-light: var(--alder-tint-light, 88%);
  --mix-dark: var(--alder-tint-dark, 80%);
}
[data-background] [data-gutter-buffer], [data-background] [data-column-number] {
  --mix-light: calc(var(--alder-tint-light, 88%) + 3%);
  --mix-dark: calc(var(--alder-tint-dark, 80%) + 5%);
}`;

export const codeOptions = {
  unsafeCSS: TINT_CSS,
  preferredHighlighter: HIGHLIGHTER,
  overflow: "scroll",
  // emits per-token `data-char` offsets: required for Cmd/Ctrl+click navigation
  useTokenTransformer: true,
} as const;

/**
 * The code views' light or dark theme: the page's (the settings choose light,
 * dark or the system's).
 */
export function useCodeThemeType(): ThemeTypes {
  const { resolvedTheme } = useTheme();
  return resolvedTheme === "dark" || resolvedTheme === "light" ? resolvedTheme : "system";
}

/**
 * Keeps the 75-slot Light-DOM syntax palette (`<style id="alder-syntax-palette">`)
 * synchronized with the user's selected light/dark code themes. Theme changes
 * update CSS rules in <0.1 ms without re-tokenizing any open code or diff view.
 */
export function HighlightProvider({ children }: { children: ReactNode }) {
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  useEffect(() => {
    void applySyntaxPalette({ codeThemeLight, codeThemeDark });
  }, [codeThemeLight, codeThemeDark]);
  return children;
}

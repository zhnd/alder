import { type HighlighterTypes, registerCustomTheme, resolveTheme } from "@pierre/diffs";

/**
 * Built-in syntax highlighting themes for code views, diffs and Markdown code blocks.
 *
 * Light and dark themes are configured independently so the user can pair any light
 * theme with any dark theme (including dark-only classics such as Tokyo Night, Dracula
 * and Nord) while following the app's light / dark appearance automatically.
 *
 * Most themes are bundled in `@pierre/highlights`; `vscode-light-modern` and
 * `vscode-dark-modern` are derived from `light-plus` and `dark-plus` with VS Code
 * Modern's editor surface and foreground colors (`registerCodeThemes`).
 */

export type CodeThemeOption = {
  /** Theme name registered with `@pierre/diffs` / `@pierre/highlights`. */
  id: string;
  /** Human-readable name shown in Settings and the Command Palette. */
  label: string;
  appearance: "light" | "dark";
  /** Editor background color, synced to `--diffs-*-bg` so empty space below short files matches. */
  bg: string;
  /** Representative token colors for the picker swatch: keyword, function, string, type. */
  swatches: readonly [string, string, string, string];
  /** Extra search terms for the Command Palette. */
  keywords?: string;
};

export const CODE_LIGHT_THEMES = [
  {
    id: "pierre-light",
    label: "Pierre Light",
    appearance: "light",
    bg: "#ffffff",
    swatches: ["#d32a61", "#693acf", "#199f43", "#a631be"],
    keywords: "default 默认",
  },
  {
    id: "vscode-light-modern",
    label: "VS Code Light Modern",
    appearance: "light",
    bg: "#ffffff",
    swatches: ["#0000ff", "#795e26", "#a31515", "#267f99"],
    keywords: "vscode modern light plus visual studio code",
  },
  {
    id: "github-light-default",
    label: "GitHub Light",
    appearance: "light",
    bg: "#ffffff",
    swatches: ["#cf222e", "#8250df", "#0a3069", "#953800"],
    keywords: "github",
  },
  {
    id: "one-light",
    label: "One Light",
    appearance: "light",
    bg: "#fafafa",
    swatches: ["#a626a4", "#4078f2", "#50a14f", "#c18401"],
    keywords: "atom one",
  },
  {
    id: "catppuccin-latte",
    label: "Catppuccin Latte",
    appearance: "light",
    bg: "#eff1f5",
    swatches: ["#8839ef", "#1e66f5", "#40a02b", "#df8e1d"],
    keywords: "catppuccin pastel",
  },
  {
    id: "vitesse-light",
    label: "Vitesse Light",
    appearance: "light",
    bg: "#ffffff",
    swatches: ["#ab5959", "#59873a", "#b56959", "#2e808f"],
    keywords: "vitesse antfu",
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    appearance: "light",
    bg: "#fdf6e3",
    swatches: ["#859900", "#268bd2", "#2aa198", "#cb4b16"],
    keywords: "solarized",
  },
  {
    id: "gruvbox-light-medium",
    label: "Gruvbox Light",
    appearance: "light",
    bg: "#fbf1c7",
    swatches: ["#9d0006", "#79740e", "#b57613", "#076678"],
    keywords: "gruvbox",
  },
  {
    id: "rose-pine-dawn",
    label: "Rosé Pine Dawn",
    appearance: "light",
    bg: "#faf4ed",
    swatches: ["#286983", "#d7827e", "#ea9d34", "#56949f"],
    keywords: "rose pine dawn",
  },
  {
    id: "everforest-light",
    label: "Everforest Light",
    appearance: "light",
    bg: "#fdf6e3",
    swatches: ["#f85552", "#8da101", "#35a77c", "#dfa000"],
    keywords: "everforest",
  },
] as const satisfies readonly CodeThemeOption[];

export const CODE_DARK_THEMES = [
  {
    id: "pierre-dark",
    label: "Pierre Dark",
    appearance: "dark",
    bg: "#0a0a0a",
    swatches: ["#ff678d", "#9d6afb", "#5ecc71", "#d568ea"],
    keywords: "default 默认",
  },
  {
    id: "vscode-dark-modern",
    label: "VS Code Dark Modern",
    appearance: "dark",
    bg: "#1f1f1f",
    swatches: ["#569cd6", "#dcdcaa", "#ce9178", "#4ec9b0"],
    keywords: "vscode modern dark plus visual studio code",
  },
  {
    id: "github-dark-default",
    label: "GitHub Dark",
    appearance: "dark",
    bg: "#0d1117",
    swatches: ["#ff7b72", "#d2a8ff", "#a5d6ff", "#79c0ff"],
    keywords: "github",
  },
  {
    id: "one-dark-pro",
    label: "One Dark Pro",
    appearance: "dark",
    bg: "#23272e",
    swatches: ["#c678dd", "#61afef", "#98c379", "#e5c07b"],
    keywords: "atom one dark",
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    appearance: "dark",
    bg: "#1e1e2e",
    swatches: ["#cba6f7", "#89b4fa", "#a6e3a1", "#f9e2af"],
    keywords: "catppuccin pastel",
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    appearance: "dark",
    bg: "#1a1b26",
    swatches: ["#bb9af7", "#7aa2f7", "#9ece6a", "#0db9d7"],
    keywords: "tokyo night",
  },
  {
    id: "vitesse-dark",
    label: "Vitesse Dark",
    appearance: "dark",
    bg: "#121212",
    swatches: ["#cb7676", "#80a665", "#c98a7d", "#5d99a9"],
    keywords: "vitesse antfu",
  },
  {
    id: "dracula",
    label: "Dracula",
    appearance: "dark",
    bg: "#282a36",
    swatches: ["#ff79c6", "#50fa7b", "#f1fa8c", "#8be9fd"],
    keywords: "dracula",
  },
  {
    id: "nord",
    label: "Nord",
    appearance: "dark",
    bg: "#2e3440",
    swatches: ["#81a1c1", "#88c0d0", "#a3be8c", "#8fbcbb"],
    keywords: "nord arctic",
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    appearance: "dark",
    bg: "#002b36",
    swatches: ["#859900", "#268bd2", "#2aa198", "#cb4b16"],
    keywords: "solarized",
  },
  {
    id: "gruvbox-dark-medium",
    label: "Gruvbox Dark",
    appearance: "dark",
    bg: "#282828",
    swatches: ["#fb4833", "#b8bb25", "#fabd2f", "#83a598"],
    keywords: "gruvbox",
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    appearance: "dark",
    bg: "#191724",
    swatches: ["#31748f", "#ebbcba", "#f6c177", "#9ccfd8"],
    keywords: "rose pine",
  },
  {
    id: "everforest-dark",
    label: "Everforest Dark",
    appearance: "dark",
    bg: "#2d353b",
    swatches: ["#e67e80", "#a7c080", "#83c092", "#dbbc7f"],
    keywords: "everforest",
  },
] as const satisfies readonly CodeThemeOption[];

export type CodeLightThemeId = (typeof CODE_LIGHT_THEMES)[number]["id"];
export type CodeDarkThemeId = (typeof CODE_DARK_THEMES)[number]["id"];

export type CodeThemeSettings = {
  codeThemeLight: CodeLightThemeId;
  codeThemeDark: CodeDarkThemeId;
};

export const CODE_THEME_DEFAULTS: CodeThemeSettings = {
  codeThemeLight: "pierre-light",
  codeThemeDark: "pierre-dark",
};

const LIGHT_BY_ID = new Map<string, CodeThemeOption>(CODE_LIGHT_THEMES.map((t) => [t.id, t]));
const DARK_BY_ID = new Map<string, CodeThemeOption>(CODE_DARK_THEMES.map((t) => [t.id, t]));

/** Resolve a saved light theme id, falling back to the default if unknown (e.g. hand-edited JSON). */
export function resolveLightTheme(id: string | undefined): CodeThemeOption {
  return (id ? LIGHT_BY_ID.get(id) : undefined) ?? CODE_LIGHT_THEMES[0];
}

/** Resolve a saved dark theme id, falling back to the default if unknown (e.g. hand-edited JSON). */
export function resolveDarkTheme(id: string | undefined): CodeThemeOption {
  return (id ? DARK_BY_ID.get(id) : undefined) ?? CODE_DARK_THEMES[0];
}

/** The `{ light, dark }` pair passed to `@pierre/diffs`'s worker pool. */
export function resolveCodeThemePair(settings: Partial<CodeThemeSettings>): {
  light: CodeLightThemeId;
  dark: CodeDarkThemeId;
} {
  return {
    light: resolveLightTheme(settings.codeThemeLight).id as CodeLightThemeId,
    dark: resolveDarkTheme(settings.codeThemeDark).id as CodeDarkThemeId,
  };
}

/** Whether either light or dark syntax theme differs from the defaults. */
export function codeThemesDiffer(a: CodeThemeSettings, b: CodeThemeSettings = CODE_THEME_DEFAULTS): boolean {
  return a.codeThemeLight !== b.codeThemeLight || a.codeThemeDark !== b.codeThemeDark;
}

/**
 * Sync the selected code themes' backgrounds to `--diffs-light-bg` and `--diffs-dark-bg`
 * on `<html>` so short files, diffs and Markdown code blocks keep a seamless surface
 * before and after highlighting. Defaults remove the inline overrides (globals.css holds them).
 */
export function applyCodeThemeSurface(settings: Partial<CodeThemeSettings>) {
  if (typeof document === "undefined") return;
  const light = resolveLightTheme(settings.codeThemeLight);
  const dark = resolveDarkTheme(settings.codeThemeDark);
  const style = document.documentElement.style;
  if (light.id === CODE_THEME_DEFAULTS.codeThemeLight) style.removeProperty("--diffs-light-bg");
  else style.setProperty("--diffs-light-bg", light.bg);
  if (dark.id === CODE_THEME_DEFAULTS.codeThemeDark) style.removeProperty("--diffs-dark-bg");
  else style.setProperty("--diffs-dark-bg", dark.bg);
}

let customThemesRegistered = false;

/**
 * Register Alder's custom Zed-format themes with `@pierre/diffs` (idempotent across HMR).
 *
 * VS Code's Dark Modern and Light Modern inherit their syntax token colors verbatim from
 * Dark+ and Light+ (`dark-plus` / `light-plus`), updating the editor surface, foreground,
 * active-line highlight and selection colors to the Modern palette.
 */
export function registerCodeThemes(backend: HighlighterTypes = "highlights") {
  if (customThemesRegistered) return;
  customThemesRegistered = true;

  registerCustomTheme(
    "vscode-dark-modern",
    async () => {
      const base = await resolveTheme("dark-plus", backend);
      if (!base.zed) throw new Error("dark-plus did not resolve a Zed theme");
      return {
        ...base.zed,
        name: "VS Code Dark Modern",
        appearance: "dark" as const,
        style: {
          ...base.zed.style,
          background: "#1f1f1f",
          text: "#cccccc",
          "editor.background": "#1f1f1f",
          "editor.foreground": "#cccccc",
          "editor.active_line.background": "#ffffff0a",
        },
      };
    },
    "zed",
  );

  registerCustomTheme(
    "vscode-light-modern",
    async () => {
      const base = await resolveTheme("light-plus", backend);
      if (!base.zed) throw new Error("light-plus did not resolve a Zed theme");
      return {
        ...base.zed,
        name: "VS Code Light Modern",
        appearance: "light" as const,
        style: {
          ...base.zed.style,
          background: "#ffffff",
          text: "#3b3b3b",
          "editor.background": "#ffffff",
          "editor.foreground": "#3b3b3b",
          "editor.active_line.background": "#0000000a",
        },
      };
    },
    "zed",
  );
}

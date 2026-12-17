import { type Theme, type ThemeFamily, tokenNames } from "@pierre/highlights";
import { themes as bundledHighlightsThemes } from "@pierre/highlights/themes/loader";

import { type CodeThemeSettings, resolveDarkTheme, resolveLightTheme } from "../code-themes";

type SyntaxEntry = {
  color?: string;
  font_style?: string | null;
  font_weight?: number | null;
};

type ResolvedSlot = {
  color?: string;
  italic: boolean;
  weight: number;
  strike: boolean;
};

export type ResolvedPalette = {
  id: string;
  appearance: "light" | "dark";
  bg: string;
  fg: string;
  slots: readonly ResolvedSlot[];
};

const COLOR_RE = /^#([a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i;
const P3_RE =
  /^color\(display-p3\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\s*\/\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+))?\s*\)$/i;

function normalizeColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!COLOR_RE.test(trimmed) && !P3_RE.test(trimmed)) return undefined;
  let c = trimmed.toLowerCase();
  if (c.startsWith("#")) {
    if (c.length <= 5) c = c.replace(/[^#]/g, "$&$&");
    if (c.length === 9 && c.endsWith("ff")) c = c.slice(0, 7);
    if (c === "#00000000") return undefined;
  }
  return c;
}

/** Match `@pierre/highlights`'s dot-scope inheritance (`keyword.control` → `keyword`). */
function resolveSyntaxScope(syntax: Record<string, string | SyntaxEntry>, name: string): SyntaxEntry | undefined {
  if (name === "emphasis.strong.italic" && syntax[name] == null) {
    const strong = resolveSyntaxScope(syntax, "emphasis.strong");
    const emphasis = resolveSyntaxScope(syntax, "emphasis");
    return {
      color: strong?.color ?? emphasis?.color,
      font_style: emphasis?.font_style,
      font_weight: strong?.font_weight,
    };
  }
  let nearest: SyntaxEntry | undefined;
  for (let k = name; k !== ""; ) {
    const v = syntax[k];
    if (typeof v === "string") return { ...nearest, color: v };
    if (v != null && typeof v === "object") {
      nearest ??= v;
      if (v.color != null) return { ...nearest, color: v.color };
    }
    const dot = k.lastIndexOf(".");
    k = dot < 0 ? "" : k.slice(0, dot);
  }
  return nearest;
}

function unwrapTheme(raw: Theme | ThemeFamily): Theme {
  return "themes" in raw && Array.isArray(raw.themes) ? raw.themes[0] : (raw as Theme);
}

/** Extract the 75-slot palette matching `@pierre/highlights`'s `tokenNames` indices. */
export function compilePalette(id: string, raw: Theme | ThemeFamily): ResolvedPalette {
  const theme = unwrapTheme(raw);
  const style = (theme.style ?? {}) as Record<string, unknown>;
  const syntax = (style.syntax ?? {}) as Record<string, string | SyntaxEntry>;
  const appearance: "light" | "dark" = theme.appearance === "light" ? "light" : "dark";
  const fg =
    normalizeColor(style["editor.foreground"] ?? style.text ?? style.foreground) ??
    (appearance === "light" ? "#1f2328" : "#e6edf3");
  const bg =
    normalizeColor(style["editor.background"] ?? style.background) ?? (appearance === "light" ? "#ffffff" : "#0a0a0a");

  const slots: ResolvedSlot[] = tokenNames.map((name) => {
    if (name === "none") return { italic: false, weight: 0, strike: false };
    if (name === "background") return { color: bg, italic: false, weight: 0, strike: false };
    if (name === "foreground") return { color: fg, italic: false, weight: 0, strike: false };
    const entry = resolveSyntaxScope(syntax, name);
    const weight =
      typeof entry?.font_weight === "number" && entry.font_weight >= 100 && entry.font_weight <= 900
        ? Math.round(entry.font_weight / 100) * 100
        : 0;
    const italic = entry?.font_style === "italic";
    const strike = name === "markup.strikethrough";
    const color = normalizeColor(entry?.color) ?? (italic || weight !== 0 || strike ? fg : undefined);
    return { color, italic, weight, strike };
  });

  return { id, appearance, bg, fg, slots };
}

const paletteCache = new Map<string, ResolvedPalette>();

async function loadRawTheme(id: string): Promise<Theme | ThemeFamily> {
  if (id === "vscode-dark-modern") {
    const base = unwrapTheme((await bundledHighlightsThemes["dark-plus"]()).default);
    return {
      ...base,
      name: "VS Code Dark Modern",
      appearance: "dark",
      style: {
        ...base.style,
        background: "#1f1f1f",
        text: "#cccccc",
        "editor.background": "#1f1f1f",
        "editor.foreground": "#cccccc",
      },
    };
  }
  if (id === "vscode-light-modern") {
    const base = unwrapTheme((await bundledHighlightsThemes["light-plus"]()).default);
    return {
      ...base,
      name: "VS Code Light Modern",
      appearance: "light",
      style: {
        ...base.style,
        background: "#ffffff",
        text: "#3b3b3b",
        "editor.background": "#ffffff",
        "editor.foreground": "#3b3b3b",
      },
    };
  }
  const loader = bundledHighlightsThemes[id as keyof typeof bundledHighlightsThemes];
  if (!loader) throw new Error(`Unknown @pierre/highlights theme: ${id}`);
  return (await loader()).default;
}

/** Load and cache a theme's 75-slot palette. */
export async function loadSyntaxPalette(id: string): Promise<ResolvedPalette> {
  const cached = paletteCache.get(id);
  if (cached) return cached;
  const raw = await loadRawTheme(id);
  const compiled = compilePalette(id, raw);
  paletteCache.set(id, compiled);
  return compiled;
}

function slotDeclarations(slot: ResolvedSlot): string {
  const parts: string[] = [];
  if (slot.color) parts.push(`color:${slot.color}`);
  if (slot.italic) parts.push("font-style:italic");
  if (slot.weight) parts.push(`font-weight:${slot.weight}`);
  if (slot.strike) parts.push("text-decoration:line-through");
  return parts.join(";");
}

function buildScopeRules(selectorPrefix: string, palette: ResolvedPalette): string {
  const lines: string[] = [`${selectorPrefix}{--hl-fg:${palette.fg};--hl-bg:${palette.bg}}`];
  for (let i = 1; i < palette.slots.length; i++) {
    const decl = slotDeclarations(palette.slots[i]);
    if (decl) lines.push(`${selectorPrefix} .hl-t${i}{${decl}}`);
  }
  return lines.join("\n");
}

/**
 * Compile light and dark palettes into one compact stylesheet (~2 KB).
 * `:root [data-syntax-mode="light"|"dark"]` matches `:root.dark` specificity
 * `(0, 3, 0)` on `.hl-t*` and comes later in source order, so Settings'
 * `SyntaxPreview` overrides app theme cleanly in both light and dark modes.
 */
export function buildSyntaxPaletteCss(light: ResolvedPalette, dark: ResolvedPalette): string {
  return [
    buildScopeRules(":root", light),
    buildScopeRules(":root.dark", dark),
    buildScopeRules(':root [data-syntax-mode="light"]', light),
    buildScopeRules(':root [data-syntax-mode="dark"]', dark),
  ].join("\n");
}

const STYLE_ID = "alder-syntax-palette";
let applySeq = 0;

/**
 * Load the selected light & dark code themes and update the single `<style>` tag
 * in `document.head`. Switching themes recolors every mounted code/diff view in
 * < 0.1 ms with zero re-tokenization.
 */
export async function applySyntaxPalette(settings: Partial<CodeThemeSettings>): Promise<void> {
  if (typeof document === "undefined") return;
  const seq = ++applySeq;
  const lightId = resolveLightTheme(settings.codeThemeLight).id;
  const darkId = resolveDarkTheme(settings.codeThemeDark).id;
  const [light, dark] = await Promise.all([loadSyntaxPalette(lightId), loadSyntaxPalette(darkId)]);
  if (seq !== applySeq) return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = buildSyntaxPaletteCss(light, dark);
}

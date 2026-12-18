import { create } from "zustand";
import { persist } from "zustand/middleware";

import { applyCodeThemeSurface, CODE_THEME_DEFAULTS, type CodeThemeSettings, codeThemesDiffer } from "../code-themes";
import { applyDiffLook, DIFF_DEFAULTS, type DiffOptions } from "../diff-options";
import type { EditorId } from "../editor-links";
import {
  applyFonts,
  codeLineHeightPx,
  FONT_DEFAULTS,
  FONT_GROUPS,
  type FontGroup,
  type FontSettings,
  fontsDiffer,
} from "../fonts";
import type { TerminalId } from "../terminal-links";
import type { TimeFormat } from "../time";
import { sharedStorage } from "./storage";

export type DiffStyle = "split" | "fluid" | "unified";

/** When an edited file saves itself: never, when the editor or the window loses it, or a second after typing stops. */
export type AutoSave = "off" | "focus" | "delay";

/** Format used when exporting review comments as a prompt for a coding agent. */
export type PromptFormat = "zh" | "en" | "compact";

/** The layouts in the order the Changes view's M key steps through them. */
export const DIFF_STYLES: readonly DiffStyle[] = ["split", "fluid", "unified"];

/** The layout after `style`, for the key that steps through them. */
export const nextDiffStyle = (style: DiffStyle) => DIFF_STYLES[(DIFF_STYLES.indexOf(style) + 1) % DIFF_STYLES.length];

/** Display preferences, the same in every worktree. */
export type Preferences = {
  /** Soft-wrap long lines in code and diffs (⌥Z). */
  wrap: boolean;
  /** File blame gutter (⌥B). */
  blame: boolean;
  /** Respect repository `.git-blame-ignore-revs` when blaming lines. */
  blameIgnoreRevs: boolean;
  /** Pin enclosing function/class headers at the top of code and diff views (Sticky Lines). */
  stickyLines: boolean;
  /** Automatically expand and scroll the Explorer file tree to the active open file. */
  autoRevealTree: boolean;
  /** Two aligned columns, two free columns joined by lines in the middle (Kaleidoscope's Fluid), or one column. */
  diffStyle: DiffStyle;
  /** Changed-files lists as a flat list or a folder tree. */
  fileView: "list" | "tree";
  /** The category the Git view's repository tab shows (branches, tags, ...). */
  repoSection: string;
  /** Panel group layouts (react-resizable-panels), by group id. */
  layouts: Record<string, string>;
  /** Columns a tab advances in code and diffs. */
  tabSize: number;
  /** Where "open in editor" opens a file; "none" hides the action. */
  editor: EditorId;
  /** External terminal launched from worktree tabs and explorer context menus; "none" hides the action. */
  terminal: TerminalId;
  /** How commit and change times show: "3 天前", 2026-03-04, or 2026-03-04 15:20. */
  timeFormat: TimeFormat;
  /** Auto-save of edited files (VS Code's files.autoSave); never over a file changed on disk meanwhile. */
  autoSave: AutoSave;
  /** Prompt format for copying review comments to a coding agent. */
  promptFormat: PromptFormat;
} & FontSettings &
  DiffOptions &
  CodeThemeSettings;

type PreferencesStore = Preferences & {
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  toggleWrap: () => void;
  toggleBlame: () => void;
  toggleBlameIgnoreRevs: () => void;
  toggleStickyLines: () => void;
  toggleAutoRevealTree: () => void;
  /** One group of font settings (UI, reading, code) back to its defaults, in one write. */
  resetFonts: (group: FontGroup) => void;
  /** Light and dark syntax highlighting themes back to their defaults, in one write. */
  resetCodeThemes: () => void;
};

/** Settings apply to every window (like VS Code's). */
const shared = sharedStorage("preferences");

export const usePreferences = create<PreferencesStore>()(
  persist(
    (set, get) => ({
      wrap: true,
      blame: false,
      blameIgnoreRevs: true,
      stickyLines: true,
      autoRevealTree: true,
      diffStyle: "split",
      fileView: "list",
      repoSection: "local",
      layouts: {},
      tabSize: 2,
      editor: "vscode",
      terminal: "terminal",
      timeFormat: "relative",
      autoSave: "off",
      promptFormat: "zh",
      ...FONT_DEFAULTS,
      ...DIFF_DEFAULTS,
      ...CODE_THEME_DEFAULTS,
      // every `set` is a storage write: only call it when the value changed
      set: (key, value) => {
        if (!Object.is(get()[key], value)) set({ [key]: value });
      },
      toggleWrap: () => set((s) => ({ wrap: !s.wrap })),
      toggleBlame: () => set((s) => ({ blame: !s.blame })),
      toggleBlameIgnoreRevs: () => set((s) => ({ blameIgnoreRevs: !s.blameIgnoreRevs })),
      toggleStickyLines: () => set((s) => ({ stickyLines: !s.stickyLines })),
      toggleAutoRevealTree: () => set((s) => ({ autoRevealTree: !s.autoRevealTree })),
      resetFonts: (group) => {
        const keys = FONT_GROUPS[group];
        if (!fontsDiffer(get(), FONT_DEFAULTS, keys)) return;
        set(Object.fromEntries(keys.map((k) => [k, FONT_DEFAULTS[k]])));
      },
      resetCodeThemes: () => {
        if (!codeThemesDiffer(get())) return;
        set({ ...CODE_THEME_DEFAULTS });
      },
    }),
    { name: "preferences", version: 1, storage: shared.storage },
  ),
);

shared.listen(usePreferences);

// The fonts live in CSS variables: set them when the saved preferences load
// (before the workbench renders, which waits for them) and on every change,
// from this window or another.
usePreferences.subscribe((next, prev) => {
  if (fontsDiffer(next, prev)) applyFonts(next);
  if (next.tabSize !== prev.tabSize) applyTabSize(next.tabSize);
  if (next.diffColors !== prev.diffColors || next.diffIntensity !== prev.diffIntensity) applyDiffLook(next);
  if (codeThemesDiffer(next, prev)) applyCodeThemeSurface(next);
});

/** The tab width, as @pierre/diffs' `--diffs-tab-size` (its default, 2, when unset). */
function applyTabSize(size: number) {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty("--diffs-tab-size", String(size));
}

/**
 * The code line height in px, for every code view's `itemMetrics.lineHeight`
 * and for anything positioned by line (the blame gutter).
 */
export function useCodeLineHeight() {
  return usePreferences(codeLineHeightPx);
}

/** Storage for react-resizable-panels' `useDefaultLayout`: layouts kept with the preferences. */
export const layoutStorage = {
  getItem: (key: string) => usePreferences.getState().layouts[key] ?? null,
  setItem: (key: string, value: string) => {
    const { layouts, set } = usePreferences.getState();
    if (layouts[key] !== value) set("layouts", { ...layouts, [key]: value });
  },
};

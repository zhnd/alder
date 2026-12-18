import {
  Code,
  Columns2,
  FolderTree,
  GitCompareArrows,
  Keyboard,
  List,
  Monitor,
  Moon,
  Palette,
  Rows2,
  Spline,
  Sun,
  Type,
} from "lucide-react";
import type { ComponentType } from "react";

/** The dialog's sections, in navigation order. */
export const SECTIONS = [
  { id: "appearance", label: "外观", description: "主题配色、时间格式与语法高亮", icon: Palette },
  { id: "font", label: "字体", description: "界面、阅读与代码排版", icon: Type },
  { id: "editor", label: "编辑器", description: "显示方式、保存策略与外部编辑器", icon: Code },
  { id: "diff", label: "差异", description: "对比布局、高亮样式与审阅导出", icon: GitCompareArrows },
  { id: "shortcuts", label: "快捷键", description: "常用键盘快捷键参考", icon: Keyboard },
] as const satisfies readonly {
  id: string;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}[];

export type SectionId = (typeof SECTIONS)[number]["id"];

/** A font offered by name; `label` when the name alone says too little. */
export type FontOption = { value: string; label?: string };

export type FontSlot = "ui" | "reading" | "code";

export type SlotConfig = {
  setting: "uiFont" | "readingFont" | "codeFont";
  /** Accessible name of the slot's control. */
  name: string;
  /** Generic family that names are drawn in after themselves. */
  generic: string;
  /** Offer only monospaced installed fonts unless asked for all. */
  monoOnly: boolean;
  /** The font used when none is chosen (stored as ""): a system generic value. */
  fallback: string;
  system: readonly FontOption[];
  common: readonly FontOption[];
};

/**
 * What each font setting offers, before the machine's own fonts:
 * - fallback: the default, stored as "" (the system font for text, system monospace for code)
 * - system: the system's own fonts (SF, New York, SF Mono on macOS), reachable only by
 *   generic names: browsers do not give pages them by name
 * - common: fonts offered by name while the machine's list cannot be read
 *   (not allowed yet, or a browser without Local Font Access)
 */
export const FONT_SLOTS = {
  ui: {
    setting: "uiFont",
    name: "界面字体",
    generic: "sans-serif",
    monoOnly: false,
    fallback: "system-ui",
    system: [{ value: "system-ui", label: "系统字体" }],
    common: [
      { value: "PingFang SC", label: "苹方" },
      { value: "Inter" },
      { value: "Helvetica Neue" },
      { value: "Microsoft YaHei", label: "微软雅黑" },
    ],
  },
  reading: {
    setting: "readingFont",
    name: "阅读字体",
    generic: "serif",
    monoOnly: false,
    fallback: "system-ui",
    system: [
      { value: "system-ui", label: "系统字体" },
      { value: "ui-serif", label: "系统衬线字体" },
    ],
    common: [
      { value: "Georgia" },
      { value: "Charter" },
      { value: "Songti SC", label: "宋体" },
      { value: "PingFang SC", label: "苹方" },
      { value: "LXGW WenKai", label: "霞鹜文楷" },
    ],
  },
  code: {
    setting: "codeFont",
    name: "代码字体",
    generic: "monospace",
    monoOnly: true,
    fallback: "ui-monospace",
    system: [{ value: "ui-monospace", label: "系统等宽字体" }],
    common: [
      { value: "Menlo" },
      { value: "Monaco" },
      { value: "JetBrains Mono" },
      { value: "Fira Code" },
      { value: "Cascadia Code" },
      { value: "Source Code Pro" },
      { value: "IBM Plex Mono" },
      { value: "Hack" },
      { value: "Consolas" },
    ],
  },
} as const satisfies Record<FontSlot, SlotConfig>;

/** One slot's options, widened (`FONT_SLOTS[slot]` alone is a union of literal types). */
export function slotConfig(slot: FontSlot): SlotConfig {
  return FONT_SLOTS[slot];
}

/** Line heights offered, as multiples of the font size. */
export const READING_LINE_HEIGHTS = [1.5, 1.6, 1.75, 1.9, 2] as const;
export const CODE_LINE_HEIGHTS = [1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2] as const;

/** The choices of the segmented settings. */
export const THEME_OPTIONS = [
  { value: "system", label: "跟随系统", icon: Monitor },
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
] as const;

export const TIME_OPTIONS = [
  { value: "relative", label: "相对时间" },
  { value: "date", label: "日期" },
  { value: "datetime", label: "日期和时间" },
] as const;

export const DIFF_STYLE_OPTIONS = [
  { value: "split", label: "左右对比", icon: Columns2 },
  { value: "fluid", label: "流式", icon: Spline },
  { value: "unified", label: "上下合并", icon: Rows2 },
] as const;

export const FILE_VIEW_OPTIONS = [
  { value: "list", label: "列表", icon: List },
  { value: "tree", label: "树", icon: FolderTree },
] as const;

export const PROMPT_FORMAT_OPTIONS = [
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
  { value: "compact", label: "@引用" },
] as const;

export const INLINE_OPTIONS = [
  { value: "word", label: "按词" },
  { value: "char", label: "按字符" },
  { value: "none", label: "不标出" },
] as const;

export const INDICATOR_OPTIONS = [
  { value: "bars", label: "色条" },
  { value: "classic", label: "+ − 符号" },
] as const;

export const COLOR_OPTIONS = [
  { value: "green-red", label: "绿 / 红" },
  { value: "blue-orange", label: "蓝 / 橙" },
] as const;

export const INTENSITY_OPTIONS = [
  { value: "soft", label: "淡" },
  { value: "normal", label: "标准" },
  { value: "strong", label: "浓" },
] as const;

/** Auto-save choices (VS Code's files.autoSave). */
export const AUTO_SAVE = [
  { value: "off", label: "关闭" },
  { value: "focus", label: "切走时" },
  { value: "delay", label: "停止输入后" },
] as const;

export const TAB_SIZES = [
  { value: "2", label: "2" },
  { value: "4", label: "4" },
  { value: "8", label: "8" },
] as const;

import type { PromptFormat } from "@/lib/state/preferences";

export const PROMPT_FORMATS: { value: PromptFormat; label: string; title: string }[] = [
  { value: "zh", label: "中文", title: "中文结构化提示词（含引用代码块）" },
  { value: "en", label: "EN", title: "English structured prompt with quoted code" },
  { value: "compact", label: "@引用", title: "紧凑 @path#L10-L20 格式（适合 Claude Code / Cursor）" },
];

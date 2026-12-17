import type { CodeThemeOption } from "@/lib/code-themes";

export type CodeThemeSelectProps = {
  label: string;
  value: string;
  options: readonly CodeThemeOption[];
  defaultId: string;
  onChange: (value: string) => void;
};

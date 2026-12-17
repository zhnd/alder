import { resolveDarkTheme, resolveLightTheme } from "@/lib/code-themes";
import { usePreferences } from "@/lib/state/preferences";

import type { SyntaxPreviewProps } from "./types";

const SAMPLE_CODE = `// 语法高亮预览：函数、类型、字符串与数字
interface FileEntry {
  path: string;
  size: number;
}

export function formatLarge(files: FileEntry[], limit = 1024): string {
  const large = files.filter((f) => f.size >= limit);
  return large.length > 0 ? \`共 \${large.length} 个大文件\` : "无大文件";
}`;

export function useService({ mode }: Pick<SyntaxPreviewProps, "mode">) {
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  const theme = mode === "dark" ? resolveDarkTheme(codeThemeDark) : resolveLightTheme(codeThemeLight);

  return {
    code: SAMPLE_CODE,
    themeLabel: theme.label,
    bg: theme.bg,
  };
}

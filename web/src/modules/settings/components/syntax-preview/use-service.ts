import type { FileContents } from "@pierre/diffs";

import { resolveDarkTheme, resolveLightTheme } from "@/lib/code-themes";
import { codeOptions } from "@/lib/highlight";
import { useCodeLineHeight, usePreferences } from "@/lib/state/preferences";

import type { SyntaxPreviewProps } from "./types";

const SAMPLE_FILE: FileContents = {
  name: "preview.ts",
  cacheKey: "settings:syntax-preview:v1",
  contents: `// 语法高亮预览：函数、类型、字符串与数字
interface FileEntry {
  path: string;
  size: number;
}

export function formatLarge(files: FileEntry[], limit = 1024): string {
  const large = files.filter((f) => f.size >= limit);
  return large.length > 0 ? \`共 \${large.length} 个大文件\` : "无大文件";
}`,
};

export function useService({ mode }: Pick<SyntaxPreviewProps, "mode">) {
  const lineHeight = useCodeLineHeight();
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  const theme = mode === "dark" ? resolveDarkTheme(codeThemeDark) : resolveLightTheme(codeThemeLight);

  const options = {
    ...codeOptions,
    themeType: mode,
    itemMetrics: { lineHeight },
    disableFileHeader: true,
    overflow: "scroll",
  } as const;

  return {
    file: SAMPLE_FILE,
    options,
    themeLabel: theme.label,
    bg: theme.bg,
  };
}

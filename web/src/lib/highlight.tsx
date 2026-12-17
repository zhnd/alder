"use client";

import { i18n, type ThemeTypes } from "@pierre/diffs";
import { useWorkerPool, WorkerPoolContextProvider } from "@pierre/diffs/react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect } from "react";

import { registerCodeThemes, resolveCodeThemePair } from "./code-themes";
import { lineDiffType } from "./diff-options";
import { usePreferences } from "./state/preferences";

/**
 * Highlighting setup shared by the file view and the diff view.
 *
 * - Backend: @pierre/highlights (Wasm, far faster and lighter than Shiki).
 *   It is experimental; flip HIGHLIGHTER to "shiki-js" to compare. The worker
 *   pool decides the backend, so it is set in both places.
 * - All tokenizing runs in a small worker pool, off the main thread.
 */
export const HIGHLIGHTER = "highlights" as const;

registerCodeThemes(HIGHLIGHTER);

// Every string the diff / code view renders, in Chinese (VS Code wording).
i18n.set({
  locale: "zh-CN",
  messages: {
    unmodifiedLines: "{count} 行未修改",
    unknownUnmodifiedLines: "可能还有更多未修改的内容",
    expandAll: "全部展开",
    expandLine: "显示整行",
    noNewlineAtEndOfFile: "文件末尾没有换行符",
    searchPlaceholder: "查找",
    replacePlaceholder: "替换",
    noSearchResults: "无结果",
    searching: "查找中…",
    searchResultCount: "{count} 个结果",
    searchResultPosition: "第 {index} 项，共 {count} 项",
    matchCase: "区分大小写",
    wholeWord: "全字匹配",
    regularExpression: "使用正则表达式",
    previousMatch: "上一个匹配项",
    nextMatch: "下一个匹配项",
    closeSearch: "关闭",
  },
});

/**
 * Inside each code view (its shadow root): changed lines mix their tint with
 * the settings' strength (`--alder-tint-*` on <html>, globals.css) instead of
 * the library's fixed amounts. The line numbers' tint stays 3% lighter, as the
 * library has it.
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
 * dark or the system's). Pass it as `themeType` to every code view: "system"
 * would follow the operating system even when the page was set otherwise.
 */
export function useCodeThemeType(): ThemeTypes {
  const { resolvedTheme } = useTheme();
  return resolvedTheme === "dark" || resolvedTheme === "light" ? resolvedTheme : "system";
}

export function HighlightProvider({ children }: { children: ReactNode }) {
  const inline = usePreferences((s) => s.diffInline);
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  return (
    <WorkerPoolContextProvider
      poolOptions={{
        workerFactory: () => new Worker(new URL("./highlight-worker.ts", import.meta.url), { type: "module" }),
        // 1 worker keeps highlighting off the main thread while saving a full worker JS/WASM heap
        // (@pierre/highlights runs in ~8ms per 1k lines); cap each LRU at 3 entries so multi-MB HAST
        // trees do not accumulate in WebKit Malloc across file/diff browsing.
        poolSize: 1,
        totalASTLRUCacheSize: 3,
      }}
      // read once, when the pool starts (the preferences have loaded: the workbench waits for them);
      // later changes go through HighlightOptionsSync
      highlighterOptions={{
        theme: resolveCodeThemePair({ codeThemeLight, codeThemeDark }),
        preferredHighlighter: HIGHLIGHTER,
        useTokenTransformer: true,
        lineDiffType: lineDiffType(inline),
      }}
    >
      <HighlightOptionsSync />
      {children}
    </WorkerPoolContextProvider>
  );
}

/**
 * The pool renders every code view and diff, so theme and inline highlight
 * settings belong to the pool: any change clears its caches, sends the new
 * options to the worker, and tells every mounted view to redraw.
 */
function HighlightOptionsSync() {
  const pool = useWorkerPool();
  const inline = usePreferences((s) => s.diffInline);
  const codeThemeLight = usePreferences((s) => s.codeThemeLight);
  const codeThemeDark = usePreferences((s) => s.codeThemeDark);
  useEffect(() => {
    pool
      ?.setRenderOptions({
        theme: resolveCodeThemePair({ codeThemeLight, codeThemeDark }),
        lineDiffType: lineDiffType(inline),
      })
      .catch(() => {});
  }, [pool, inline, codeThemeLight, codeThemeDark]);
  return null;
}

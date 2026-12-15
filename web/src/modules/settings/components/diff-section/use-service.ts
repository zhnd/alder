import { DIFF_CONTEXTS, type DiffOptions } from "@/lib/diff-options";
import { type Preferences, type PromptFormat, usePreferences } from "@/lib/state/preferences";

export function useService() {
  const diffStyle = usePreferences((s) => s.diffStyle);
  const fileView = usePreferences((s) => s.fileView);
  const promptFormat = usePreferences((s) => s.promptFormat);
  const ignoreWhitespace = usePreferences((s) => s.diffIgnoreWhitespace);
  const context = usePreferences((s) => s.diffContext);
  const inline = usePreferences((s) => s.diffInline);
  const indicators = usePreferences((s) => s.diffIndicators);
  const colors = usePreferences((s) => s.diffColors);
  const intensity = usePreferences((s) => s.diffIntensity);
  const set = usePreferences((s) => s.set);
  return {
    diffStyle,
    fileView,
    promptFormat,
    ignoreWhitespace,
    context: String(context),
    contexts: DIFF_CONTEXTS.map((n) => ({ value: String(n), label: `${n} 行` })),
    inline,
    indicators,
    colors,
    intensity,
    setDiffStyle: (v: string) => set("diffStyle", v as Preferences["diffStyle"]),
    setFileView: (v: string) => set("fileView", v as Preferences["fileView"]),
    setPromptFormat: (v: string) => set("promptFormat", v as PromptFormat),
    setIgnoreWhitespace: (v: boolean) => set("diffIgnoreWhitespace", v),
    setContext: (v: string) => set("diffContext", Number(v)),
    setInline: (v: string) => set("diffInline", v as DiffOptions["diffInline"]),
    setIndicators: (v: string) => set("diffIndicators", v as DiffOptions["diffIndicators"]),
    setColors: (v: string) => set("diffColors", v as DiffOptions["diffColors"]),
    setIntensity: (v: string) => set("diffIntensity", v as DiffOptions["diffIntensity"]),
  };
}

"use client";

import { StaticCode } from "@/components/code-surface/static-code";
import { Segmented } from "@/components/segmented";

import type { SyntaxPreviewProps } from "./types";
import { useService } from "./use-service";

const PREVIEW_MODES = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
] as const;

/** Live syntax-highlighted code sample using the 75-slot CSS palette (instant theme switching). */
export function SyntaxPreview({ mode, onMode }: SyntaxPreviewProps) {
  const { code, themeLabel, bg } = useService({ mode });
  return (
    <div className="bg-muted/20 px-4 py-3.5">
      <div className="mb-2.5 flex items-center justify-between text-[12px] text-muted-foreground">
        <span>预览 · {themeLabel}</span>
        <Segmented
          size="sm"
          label="预览模式"
          value={mode}
          options={PREVIEW_MODES}
          onChange={(v) => onMode(v as "light" | "dark")}
        />
      </div>
      <div className="overflow-hidden rounded-md border border-border/70 py-1" style={{ backgroundColor: bg }}>
        <StaticCode code={code} lang="typescript" showLineNumbers mode={mode} />
      </div>
    </div>
  );
}

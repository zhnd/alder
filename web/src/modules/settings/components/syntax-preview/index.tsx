"use client";

import { File } from "@pierre/diffs/react";

import { Segmented } from "@/components/segmented";

import type { SyntaxPreviewProps } from "./types";
import { useService } from "./use-service";

const PREVIEW_MODES = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
] as const;

/** Live syntax-highlighted code sample using the same worker pool as the editor and diffs. */
export function SyntaxPreview({ mode, onMode }: SyntaxPreviewProps) {
  const { file, options, themeLabel, bg } = useService({ mode });
  return (
    <div className="pt-3.5">
      <div className="mb-2 flex items-center justify-between text-[12px] text-muted-foreground">
        <span>预览 · {themeLabel}</span>
        <Segmented
          size="sm"
          label="预览模式"
          value={mode}
          options={PREVIEW_MODES}
          onChange={(v) => onMode(v as "light" | "dark")}
        />
      </div>
      <div className="overflow-hidden rounded-lg border py-2" style={{ backgroundColor: bg }}>
        <File file={file} options={options} />
      </div>
    </div>
  );
}

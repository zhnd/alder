"use client";

import { cn } from "@/lib/utils";

import { SyntaxLine } from "../syntax-line";
import type { StaticCodeProps } from "./types";
import { useService } from "./use-service";

/** Compact non-virtualized syntax-highlighted block for Markdown fences and Settings preview. */
export function StaticCode({ code, lang, showLineNumbers = false, wrap = false, mode }: StaticCodeProps) {
  const { rows } = useService({ code, lang });
  const digits = Math.max(2, String(rows.length).length);
  return (
    <div
      data-syntax-mode={mode}
      className={cn("alder-code-surface py-1", wrap ? "overflow-x-hidden" : "overflow-x-auto")}
    >
      <div className={cn("min-w-full", !wrap && "w-max")}>
        {rows.map((row) => (
          <div key={row.lineNumber} className="flex items-start px-3" data-line={row.lineNumber}>
            {showLineNumbers && (
              <span
                aria-hidden
                className="mr-4 shrink-0 text-right text-muted-foreground/65 select-none tabular-nums"
                style={{ minWidth: `${digits}ch` }}
              >
                {row.lineNumber}
              </span>
            )}
            <span className={cn("min-w-0 flex-1", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}>
              <SyntaxLine text={row.text} runs={row.runs} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

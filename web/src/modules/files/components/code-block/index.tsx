"use client";

import { StaticCode } from "@/components/code-surface/static-code";

import type { Props } from "./types";

/** A fenced code block in rendered Markdown, highlighted via `@pierre/highlights` flat tokens. */
export function CodeBlock({ code, lang }: Props) {
  return (
    <div className="md-code">
      <StaticCode code={code} lang={lang || "plain"} wrap />
    </div>
  );
}

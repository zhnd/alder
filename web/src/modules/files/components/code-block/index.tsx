"use client";

import { File } from "@pierre/diffs/react";

import { codeCacheKey, codeFileName } from "./libs";
import type { Props } from "./types";
import { useService } from "./use-service";

/** A fenced code block in rendered Markdown, highlighted by the same workers and theme as the source view. */
export function CodeBlock({ code, lang }: Props) {
  const { options } = useService();
  return (
    <div className="md-code">
      <File file={{ name: codeFileName(lang), contents: code, cacheKey: codeCacheKey(lang, code) }} options={options} />
    </div>
  );
}

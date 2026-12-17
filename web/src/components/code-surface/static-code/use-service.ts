import { useMemo } from "react";

import { ViewportTokenizer } from "@/lib/syntax";

import type { StaticCodeProps } from "./types";

/** Synchronously tokenize a short code block into compact flat runs and immediately dispose Wasm. */
export function useService({ code, lang }: Pick<StaticCodeProps, "code" | "lang">) {
  const rows = useMemo(() => {
    const tok = new ViewportTokenizer(code, lang, Number.MAX_SAFE_INTEGER);
    try {
      tok.ensureRange(tok.lineCount);
      return tok.lines.map((text, i) => ({
        lineNumber: i + 1,
        text,
        runs: tok.getLineRuns(i),
      }));
    } finally {
      tok.dispose();
    }
  }, [code, lang]);

  return { rows };
}

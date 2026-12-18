import { useEffect, useMemo } from "react";

import { ViewportTokenizer } from "@/lib/syntax";

/**
 * StrictMode-safe hook owning one synchronous `@pierre/highlights` viewport tokenizer.
 * Re-attaches transparently after dev-mode double-effect cleanup and releases any
 * pooled streaming Wasm instance immediately on unmount or file change.
 */
export function useViewportTokenizer(
  codeOrLines: string | readonly string[],
  pathOrLang: string,
  initialLines = 90,
): ViewportTokenizer {
  const tokenizer = useMemo(
    () => new ViewportTokenizer(codeOrLines, pathOrLang, initialLines),
    [codeOrLines, pathOrLang, initialLines],
  );

  useEffect(() => {
    tokenizer.attach();
    return () => tokenizer.dispose();
  }, [tokenizer]);

  return tokenizer;
}

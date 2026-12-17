import { useEffect, useMemo, useState } from "react";

import { ViewportTokenizer } from "@/lib/syntax";

/**
 * StrictMode-safe React hook owning one viewport-only `@pierre/highlights` Wasm
 * `ViewportTokenizer`. Accepts either a raw string or an existing line array
 * (avoiding join/re-split copies for diffs).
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
  const [, setTokenVersion] = useState(0);
  useEffect(() => {
    const wasDisposed = !tokenizer.isAttached;
    tokenizer.attach();
    if (wasDisposed) setTokenVersion((v) => v + 1);
    return () => tokenizer.dispose();
  }, [tokenizer]);
  return tokenizer;
}

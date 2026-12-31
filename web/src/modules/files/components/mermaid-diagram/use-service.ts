import { useTheme } from "next-themes";
import { useEffect, useId, useState } from "react";

import type { Props } from "./types";

let initializedTheme: string | null = null;
let renderQueue: Promise<void> = Promise.resolve();

/**
 * Draw the diagram with Mermaid, loaded on first use (it is large). Strict
 * security: labels are text, links and scripts in the source do nothing.
 * Serialized through a module-level queue so multiple diagrams never race
 * global `mermaid.initialize()` / `mermaid.render()`.
 */
export function useService({ code }: Props) {
  const { resolvedTheme } = useTheme();
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  const [result, setResult] = useState<{ svg: string } | { error: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const theme = resolvedTheme === "dark" ? "dark" : "neutral";
    const task = async () => {
      if (cancelled) return;
      try {
        const { default: mermaid } = await import("mermaid");
        if (cancelled) return;
        if (initializedTheme !== theme) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme,
            fontFamily: "var(--font-sans)",
          });
          initializedTheme = theme;
        }
        const { svg } = await mermaid.render(id, code);
        if (!cancelled) setResult({ svg });
      } catch (e) {
        // on a syntax error Mermaid leaves its scratch element (`d` + id) in <body>
        document.getElementById(`d${id}`)?.remove();
        if (!cancelled) setResult({ error: e instanceof Error ? e.message : String(e) });
      }
    };
    renderQueue = renderQueue.then(task, task);
    return () => {
      cancelled = true;
    };
  }, [code, resolvedTheme, id]);

  return { result };
}

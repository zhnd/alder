import { useEffect, useMemo, useRef, useState } from "react";

import { activeScopesAtLine, type CodeScope, extractScopes, sameActiveScopes } from "./libs";

const EMPTY_SCOPES: readonly CodeScope[] = Object.freeze([]);

/**
 * Track enclosing scope headers at the top of a scrollable code or diff viewport.
 * Runs `extractScopes` once per document and updates React state on scroll ONLY
 * when the active scope line stack actually changes (zero re-renders on normal scroll frames).
 */
export function useStickyLines({
  lines,
  path,
  enabled,
  scrollEl,
  resolveTopLine,
}: {
  lines: readonly string[];
  path: string;
  enabled: boolean;
  scrollEl: HTMLElement | null;
  /** Given `scrollTop`, return the 1-based line number currently at the top of the viewport (or 0 if none). */
  resolveTopLine: (scrollTop: number) => number;
}): readonly CodeScope[] {
  const scopes = useMemo(() => (enabled ? extractScopes(lines, path) : EMPTY_SCOPES), [enabled, lines, path]);
  const [active, setActive] = useState<readonly CodeScope[]>(EMPTY_SCOPES);
  const activeRef = useRef<readonly CodeScope[]>(EMPTY_SCOPES);
  const resolveRef = useRef(resolveTopLine);
  resolveRef.current = resolveTopLine;

  useEffect(() => {
    if (!enabled || scopes.length === 0 || !scrollEl) {
      if (activeRef.current.length > 0) {
        activeRef.current = EMPTY_SCOPES;
        setActive(EMPTY_SCOPES);
      }
      return;
    }

    let raf = 0;
    const update = () => {
      raf = 0;
      const topLine = resolveRef.current(scrollEl.scrollTop);
      const next = activeScopesAtLine(scopes, topLine, 3);
      if (!sameActiveScopes(activeRef.current, next)) {
        activeRef.current = next;
        setActive(next);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      scrollEl.removeEventListener("scroll", schedule);
    };
  }, [enabled, scopes, scrollEl]);

  return enabled ? active : EMPTY_SCOPES;
}

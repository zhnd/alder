import { memo, type ReactNode } from "react";

import { MARK_DIFF, MARK_SEARCH, MARK_SEARCH_CURRENT, mergeTokenMarks } from "@/lib/syntax";

import type { SyntaxLineProps } from "./types";

/** Word characters that may be Cmd/Alt-clicked for go-to-definition / find-references. */
const IDENT_CHAR_RE = /[A-Za-z0-9_$]/;

/**
 * Renders one source/diff line from compact flat `[start, end, tokenId]` runs.
 *
 * - Fast path (98%+ of lines with no inline diff/search marks): walks `runs` directly
 *   with zero intermediate array allocation.
 * - Emits bare text nodes for unstyled non-identifier segments (indentation, punctuation
 *   gaps), cutting ~30–45% of DOM `<span>` elements while keeping `data-char` on every
 *   colored or clickable token for Cmd/Alt+click navigation.
 * - Memoized so already-mounted rows skip reconciliation across renders.
 */
export const SyntaxLine = memo(function SyntaxLine({
  text,
  runs,
  diffMarks,
  diffKind,
  searchMarks,
  currentSearch,
}: SyntaxLineProps) {
  if (text.length === 0) return <br />;

  const hasMarks =
    (diffMarks !== undefined && diffMarks.length > 0) ||
    (searchMarks !== undefined && searchMarks.length > 0) ||
    currentSearch !== null;

  const nodes: ReactNode[] = [];

  if (!hasMarks) {
    for (let i = 0; i < runs.length; i += 3) {
      const start = runs[i];
      const end = runs[i + 1];
      const tokenId = runs[i + 2];
      const slice = text.slice(start, end);
      if (tokenId === 0 && !IDENT_CHAR_RE.test(slice)) {
        nodes.push(slice);
      } else {
        nodes.push(
          <span key={start} className={tokenId > 0 ? `hl-t${tokenId}` : undefined} data-char={start}>
            {slice}
          </span>,
        );
      }
    }
    return <>{nodes}</>;
  }

  const segments = mergeTokenMarks(runs, diffMarks, searchMarks, currentSearch);
  const diffClass = diffKind === "deletion" ? "alder-mark-del" : "alder-mark-add";

  for (let i = 0; i < segments.length; i += 4) {
    const start = segments[i];
    const end = segments[i + 1];
    const tokenId = segments[i + 2];
    const flags = segments[i + 3];
    let cls = tokenId > 0 ? `hl-t${tokenId}` : "";
    if (flags & MARK_DIFF) cls = cls ? `${cls} ${diffClass}` : diffClass;
    if (flags & MARK_SEARCH_CURRENT) cls = cls ? `${cls} alder-search-current` : "alder-search-current";
    else if (flags & MARK_SEARCH) cls = cls ? `${cls} alder-search-hit` : "alder-search-hit";
    const slice = text.slice(start, end);
    if (cls === "" && !IDENT_CHAR_RE.test(slice)) {
      nodes.push(slice);
    } else {
      nodes.push(
        <span key={start} className={cls || undefined} data-char={start}>
          {slice}
        </span>,
      );
    }
  }
  return <>{nodes}</>;
});

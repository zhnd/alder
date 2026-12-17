import { MARK_DIFF, MARK_SEARCH, MARK_SEARCH_CURRENT, mergeTokenMarks } from "@/lib/syntax";

import type { SyntaxLineProps } from "./types";

/**
 * Renders one source/diff line from compact flat `[start, end, tokenId]` runs.
 * Uses CSS palette classes (`.hl-t<id>`) rather than inline styles, and emits
 * `data-char` UTF-16 offsets on every span for Cmd/Alt+click navigation.
 */
export function SyntaxLine({ text, runs, diffMarks, diffKind, searchMarks, currentSearch }: SyntaxLineProps) {
  if (text.length === 0) return <br />;
  const segments = mergeTokenMarks(runs, diffMarks, searchMarks, currentSearch);
  const diffClass = diffKind === "deletion" ? "alder-mark-del" : "alder-mark-add";
  const nodes: React.JSX.Element[] = [];

  for (let i = 0; i < segments.length; i += 4) {
    const start = segments[i];
    const end = segments[i + 1];
    const tokenId = segments[i + 2];
    const flags = segments[i + 3];
    let cls = tokenId > 0 ? `hl-t${tokenId}` : "";
    if (flags & MARK_DIFF) cls = cls ? `${cls} ${diffClass}` : diffClass;
    if (flags & MARK_SEARCH_CURRENT) cls = cls ? `${cls} alder-search-current` : "alder-search-current";
    else if (flags & MARK_SEARCH) cls = cls ? `${cls} alder-search-hit` : "alder-search-hit";
    nodes.push(
      <span key={start} className={cls || undefined} data-char={start}>
        {text.slice(start, end)}
      </span>,
    );
  }
  return <>{nodes}</>;
}

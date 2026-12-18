import { elideDirectoryPath } from "./libs";

/** Render plain text with matched UTF-16 character indices highlighted in `--signal`. */
export function HighlightedText({
  text,
  positions,
  className,
}: {
  text: string;
  positions: readonly number[];
  className?: string;
}) {
  if (positions.length === 0) return <span className={className}>{text}</span>;
  const set = new Set(positions);
  const out = [];
  for (let i = 0; i < text.length; i++) {
    out.push(
      set.has(i) ? (
        <span key={i} className="font-semibold text-signal">
          {text[i]}
        </span>
      ) : (
        text[i]
      ),
    );
  }
  return <span className={className}>{out}</span>;
}

/**
 * File or folder path with highlighted fuzzy matches.
 * Long parent directory paths elide from the left (`…/parent/child`) while preserving
 * matched characters and the immediate parent folder (like VS Code & WebStorm).
 */
export function HighlightedPath({
  path,
  positions,
  isDir = false,
  hideParent = false,
}: {
  path: string;
  positions: readonly number[];
  isDir?: boolean;
  hideParent?: boolean;
}) {
  const slash = path.lastIndexOf("/");
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const nameOffset = slash + 1;
  const namePositions: number[] = [];
  const dirPositions: number[] = [];
  for (const p of positions) {
    if (p >= nameOffset) namePositions.push(p - nameOffset);
    else if (p < slash) dirPositions.push(p);
  }

  const rawDir = !hideParent && slash > 0 ? path.slice(0, slash) : "";
  const dir = rawDir ? elideDirectoryPath(rawDir, dirPositions) : null;

  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className={isDir ? "shrink-0 font-medium text-foreground" : "shrink-0 text-foreground"}>
        <HighlightedText text={name} positions={namePositions} />
        {isDir && <span className="text-muted-foreground">/</span>}
      </span>
      {dir && (
        <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground" title={rawDir}>
          <HighlightedText text={dir.text} positions={dir.positions} />
        </span>
      )}
    </span>
  );
}

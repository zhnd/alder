import type {
  ChangeContent,
  ChangeTypes,
  ContextContent,
  FileContents,
  FileDiffMetadata,
  Hunk,
  LineDiffTypes,
} from "@pierre/diffs";

import type { LineChanges } from "@/api";

/**
 * How diffs are computed and drawn: the settings' diff options. The app
 * finds which lines changed in a file (git's diff, with and without
 * whitespace) and the page builds the hunks with the context set here
 * (`diffFiles`); a commit's whole patch comes from git, so the app is
 * asked for the same (`ignore_whitespace`, `context`).
 */
export type DiffOptions = {
  /**
   * Lines that differ only in whitespace (indentation, trailing, runs inside the
   * line) count as unchanged: git's `-w`, for the commit patch and the browser's diffs alike.
   */
  diffIgnoreWhitespace: boolean;
  /** Unchanged lines shown around each change; the rest folds behind "N 行未修改". */
  diffContext: number;
  /** Highlight of what changed inside a changed line. */
  diffInline: "word" | "char" | "none";
  /** How changed lines are marked beside the code: coloured bars, or + and - signs (classic). */
  diffIndicators: "bars" | "classic";
  /** The colours of additions and deletions: green and red, or blue and orange (easier to tell apart for red-green colour blindness). */
  diffColors: "green-red" | "blue-orange";
  /** How strongly changed lines are tinted. */
  diffIntensity: "soft" | "normal" | "strong";
};

export const DIFF_DEFAULTS: DiffOptions = {
  diffIgnoreWhitespace: false,
  diffContext: 3,
  diffInline: "word",
  diffIndicators: "bars",
  diffColors: "green-red",
  diffIntensity: "normal",
};

/**
 * Colours and tint live in CSS (globals.css) under data attributes on <html>,
 * so every code view, the file lists and the commit graph change together.
 * The defaults set no attribute.
 */
export function applyDiffLook({ diffColors, diffIntensity }: Pick<DiffOptions, "diffColors" | "diffIntensity">) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  setAttribute(root, "data-diff-colors", diffColors === DIFF_DEFAULTS.diffColors ? null : diffColors);
  setAttribute(root, "data-diff-intensity", diffIntensity === DIFF_DEFAULTS.diffIntensity ? null : diffIntensity);
}

function setAttribute(el: HTMLElement, name: string, value: string | null) {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/** Context sizes offered (git's default is 3). */
export const DIFF_CONTEXTS = [3, 5, 10, 25] as const;

/**
 * The options that change a diff's content, as a short string: the commit
 * patch's query key, and diff cache keys.
 */
export function diffSignature({
  diffIgnoreWhitespace,
  diffContext,
}: Pick<DiffOptions, "diffIgnoreWhitespace" | "diffContext">) {
  return `${diffIgnoreWhitespace ? "w" : ""}u${diffContext}`;
}

/**
 * A CodeView item version for a diff: CodeView keeps an item it already shows
 * until its `version` changes, so a diff recomputed with other options must
 * carry another version. `base` is the data's version (its update time, or 0).
 */
export function diffVersion(
  base: number,
  { diffIgnoreWhitespace, diffContext }: Pick<DiffOptions, "diffIgnoreWhitespace" | "diffContext">,
) {
  const context = Math.max(0, (DIFF_CONTEXTS as readonly number[]).indexOf(diffContext));
  return base * 16 + (diffIgnoreWhitespace ? 1 : 0) + context * 2;
}

/**
 * The inline highlight as @pierre/diffs' `lineDiffType` (used when lazy edit mode mounts).
 */
export function lineDiffType(inline: DiffOptions["diffInline"]): LineDiffTypes {
  return inline === "word" ? "word-alt" : inline;
}

/**
 * Build a `FileDiffMetadata` directly from Rust's `LineChanges` blocks without
 * serializing or re-parsing a unified patch string (zero `@pierre/diffs` runtime
 * overhead and zero duplicate file splits).
 *
 * Blocks closer than twice `diffContext` merge into one hunk, matching `git diff`.
 */
export function diffFiles(
  oldFile: FileContents,
  newFile: FileContents,
  changes: LineChanges,
  { diffIgnoreWhitespace, diffContext }: Pick<DiffOptions, "diffIgnoreWhitespace" | "diffContext">,
): FileDiffMetadata {
  const blocks = (diffIgnoreWhitespace ? changes.ignoring_whitespace : null) ?? changes.exact;
  const oldLines = splitLines(oldFile.contents);
  const newLines = splitLines(newFile.contents);

  const hunks: Hunk[] = [];
  let prevO1 = 0;
  let splitRow = 0;
  let unifiedRow = 0;

  for (let first = 0; first < blocks.length; ) {
    let last = first;
    while (last + 1 < blocks.length && blocks[last + 1][0] - blocks[last][1] <= 2 * diffContext) last++;
    const o0 = Math.max(0, blocks[first][0] - diffContext);
    const o1 = Math.min(oldLines.length, blocks[last][1] + diffContext);
    const n0 = blocks[first][2] - (blocks[first][0] - o0);
    const n1 = blocks[last][3] + (o1 - blocks[last][1]);

    const collapsedBefore = o0 - prevO1;
    splitRow += collapsedBefore;
    unifiedRow += collapsedBefore;

    const hunkContent: (ContextContent | ChangeContent)[] = [];
    let atOld = o0;
    let atNew = n0;
    let deletionLines = 0;
    let additionLines = 0;
    let splitLineCount = 0;
    let unifiedLineCount = 0;

    for (let k = first; k <= last; k++) {
      const [b0, b1, c0, c1] = blocks[k];
      if (b0 > atOld) {
        const ctx = b0 - atOld;
        hunkContent.push({
          type: "context",
          lines: ctx,
          deletionLineIndex: atOld,
          additionLineIndex: atNew,
        });
        splitLineCount += ctx;
        unifiedLineCount += ctx;
        atOld = b0;
        atNew = c0;
      }
      const dels = b1 - b0;
      const adds = c1 - c0;
      if (dels > 0 || adds > 0) {
        hunkContent.push({
          type: "change",
          deletions: dels,
          deletionLineIndex: b0,
          additions: adds,
          additionLineIndex: c0,
        });
        deletionLines += dels;
        additionLines += adds;
        splitLineCount += Math.max(dels, adds);
        unifiedLineCount += dels + adds;
      }
      atOld = b1;
      atNew = c1;
    }

    if (o1 > atOld) {
      const ctx = o1 - atOld;
      hunkContent.push({
        type: "context",
        lines: ctx,
        deletionLineIndex: atOld,
        additionLineIndex: atNew,
      });
      splitLineCount += ctx;
      unifiedLineCount += ctx;
    }

    const deletionCount = o1 - o0;
    const additionCount = n1 - n0;
    const deletionStart = deletionCount > 0 ? o0 + 1 : o0;
    const additionStart = additionCount > 0 ? n0 + 1 : n0;

    hunks.push({
      collapsedBefore,
      deletionStart,
      deletionCount,
      deletionLines,
      deletionLineIndex: o0,
      additionStart,
      additionCount,
      additionLines,
      additionLineIndex: n0,
      hunkContent,
      hunkSpecs: `@@ -${deletionStart},${deletionCount} +${additionStart},${additionCount} @@\n`,
      splitLineStart: splitRow,
      splitLineCount,
      unifiedLineStart: unifiedRow,
      unifiedLineCount,
      noEOFCRDeletions: o1 === oldLines.length && o1 > 0 && !oldLines[o1 - 1].endsWith("\n"),
      noEOFCRAdditions: n1 === newLines.length && n1 > 0 && !newLines[n1 - 1].endsWith("\n"),
    });

    splitRow += splitLineCount;
    unifiedRow += unifiedLineCount;
    prevO1 = o1;
    first = last + 1;
  }

  const trailing = Math.max(0, oldLines.length - prevO1);
  splitRow += trailing;
  unifiedRow += trailing;

  let type: ChangeTypes = "change";
  if (oldFile.name !== newFile.name) {
    type = hunks.length > 0 ? "rename-changed" : "rename-pure";
  } else if (oldLines.length === 0 && newLines.length > 0) {
    type = "new";
  } else if (newLines.length === 0 && oldLines.length > 0) {
    type = "deleted";
  }

  return {
    name: newFile.name,
    prevName: oldFile.name !== newFile.name ? oldFile.name : undefined,
    type,
    hunks,
    splitLineCount: splitRow,
    unifiedLineCount: unifiedRow,
    isPartial: false,
    deletionLines: oldLines,
    additionLines: newLines,
    deletionCharacterCount: oldFile.contents.length,
    additionCharacterCount: newFile.contents.length,
    cacheKey:
      oldFile.cacheKey != null && newFile.cacheKey != null
        ? JSON.stringify(["diff", oldFile.cacheKey, newFile.cacheKey])
        : undefined,
  };
}

/** Lines with their newlines, split as `@pierre/diffs` splits a whole file. */
function splitLines(contents: string): string[] {
  if (contents === "") return [];
  const out: string[] = [];
  let start = 0;
  for (;;) {
    const nl = contents.indexOf("\n", start);
    if (nl === -1) {
      if (start < contents.length) out.push(contents.slice(start));
      break;
    }
    out.push(contents.slice(start, nl + 1));
    start = nl + 1;
  }
  return out;
}

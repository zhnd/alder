import type { FileDiffMetadata } from "@pierre/diffs";

import type { Change, ChangeKind } from "@/api";

import type { ChangeDir, ChangeGroup, ChangeRowItem } from "./types";

/** The groups a changed file is in: a conflict is in the merge group only. */
export function groupsOf(c: Change): ChangeGroup[] {
  if (c.kind === "conflicted") return ["merge"];
  const out: ChangeGroup[] = [];
  if (c.staged) out.push("staged");
  if (c.unstaged || out.length === 0) out.push("changes");
  return out;
}

/** What a group says changed: the staged part in "staged", the unstaged part in "changes". */
export function kindIn(c: Change, group: ChangeGroup): ChangeKind {
  if (group === "staged") return c.staged ?? c.kind;
  if (group === "changes") return c.unstaged ?? c.kind;
  return c.kind;
}

/**
 * Which part of a file a group's entry shows. A file with staged and unstaged
 * changes shows only its staged part (HEAD against the index) in "staged" and
 * only its unstaged part (the index against the working tree) in "changes";
 * otherwise either part is the whole change against HEAD (null).
 */
export function partOf(c: Change, group: ChangeGroup): "staged" | "unstaged" | null {
  if (c.kind === "conflicted" || !c.staged || !c.unstaged) return null;
  return group === "staged" ? "staged" : "unstaged";
}

/** A side bar row's key, and the closed-folder key, within a group. */
export function groupKey(group: ChangeGroup, path: string) {
  return `${group}:${path}`;
}

/** Changes whose path (or pre-rename path) holds the filter text (any case); all of them without one. */
export function filterChanges(list: Change[], filter: string) {
  const q = filter.trim().toLowerCase();
  return q
    ? list.filter((c) => c.path.toLowerCase().includes(q) || (c.old_path?.toLowerCase().includes(q) ?? false))
    : list;
}

/** Nested folders with single-child chains compacted ("web/src/modules"). Optionally sorted by a recency timestamp desc. */
export function buildChangeTree(files: Change[], recency?: (c: Change) => number): ChangeDir {
  const root: ChangeDir = { name: "", path: "", dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let d = root;
    for (const seg of parts.slice(0, -1)) {
      const path = d.path ? `${d.path}/${seg}` : seg;
      let next = d.dirs.get(seg);
      if (!next) {
        next = { name: seg, path, dirs: new Map(), files: [] };
        d.dirs.set(seg, next);
      }
      d = next;
    }
    d.files.push(f);
  }
  const compact = (d: ChangeDir): ChangeDir => {
    for (const [k, c] of d.dirs) d.dirs.set(k, compact(c));
    if (d.path && d.files.length === 0 && d.dirs.size === 1) {
      const only = [...d.dirs.values()][0];
      return { ...only, name: `${d.name}/${only.name}` };
    }
    return d;
  };
  const compacted = compact(root);
  if (!recency) return compacted;
  const sortByRecency = (d: ChangeDir): number => {
    let newest = 0;
    const dirTimes = new Map<string, number>();
    for (const [k, child] of d.dirs) {
      const t = sortByRecency(child);
      dirTimes.set(k, t);
      if (t > newest) newest = t;
    }
    for (const f of d.files) {
      const t = recency(f);
      if (t > newest) newest = t;
    }
    d.files.sort((a, b) => recency(b) - recency(a) || a.path.localeCompare(b.path));
    if (d.dirs.size > 1) {
      const entries = [...d.dirs.entries()].sort(
        ([ka], [kb]) => (dirTimes.get(kb) ?? 0) - (dirTimes.get(ka) ?? 0) || ka.localeCompare(kb),
      );
      d.dirs = new Map(entries);
    }
    return newest;
  };
  sortByRecency(compacted);
  return compacted;
}

/** A group's visible rows in depth-first order, folders before files; `closed` holds `groupKey`s. */
export function flattenChangeTree(
  d: ChangeDir,
  group: ChangeGroup,
  depth: number,
  closed: Set<string>,
  out: ChangeRowItem[],
) {
  for (const c of d.dirs.values()) {
    const open = !closed.has(groupKey(group, c.path));
    out.push({ kind: "dir", key: `d:${groupKey(group, c.path)}`, group, dir: c, depth, open });
    if (open) flattenChangeTree(c, group, depth + 1, closed, out);
  }
  for (const change of d.files)
    out.push({ kind: "file", key: groupKey(group, change.path), group, change, depth, showDir: false });
  return out;
}

/** Every file of the tree in the order the side bar shows it, folders open or not. */
export function treeOrder(d: ChangeDir, out: Change[] = []) {
  for (const c of d.dirs.values()) treeOrder(c, out);
  out.push(...d.files);
  return out;
}

/** Whether a folder row holds the file at `path` (a compacted folder is keyed by its deepest path). */
export function holds(dirPath: string, path: string) {
  return path.startsWith(`${dirPath}/`);
}

/** Whether quoted code reads as lines `start`..`end` of one side of a diff, line endings aside. */
export function stillReads(
  fileDiff: FileDiffMetadata,
  side: "additions" | "deletions",
  c: { start: number; end: number; code: string },
) {
  return splitLines(linesOf(fileDiff, side, c.start, c.end)).join("\n") === splitLines(c.code).join("\n");
}

/** Whether quoted code reads as lines `start`..`end` of plain file text, line endings aside. */
export function stillReadsText(content: string, c: { start: number; end: number; code: string }) {
  const lines = splitLines(content);
  return lines.slice(c.start - 1, c.end).join("\n") === splitLines(c.code).join("\n");
}

/** Lines `start`..`end` (1-based, inclusive) of one side of a diff, with their newlines. */
export function linesOf(fileDiff: FileDiffMetadata, side: "additions" | "deletions", start: number, end: number) {
  const lines = side === "additions" ? fileDiff.additionLines : fileDiff.deletionLines;
  return lines.slice(start - 1, end).join("");
}

/** Lines `start`..`end` (1-based, inclusive) of plain file text, with a trailing newline. */
export function linesOfText(content: string, start: number, end: number) {
  const slice = splitLines(content).slice(start - 1, end);
  return slice.length > 0 ? `${slice.join("\n")}\n` : "";
}

/** Lock files package managers write: their diffs are long and rarely read. */
const LOCK_FILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "composer.lock",
  "poetry.lock",
  "Pipfile.lock",
  "uv.lock",
  "go.sum",
  "flake.lock",
  "Package.resolved",
  "pubspec.lock",
  "mix.lock",
  "packages.lock.json",
]);

const GENERATED_NAME = /\.(min\.(js|css)|map|pb\.go|g\.dart|freezed\.dart)$|_pb2(_grpc)?\.pyi?$|\.generated\.[^/]+$/;
const GENERATED_DIR = /(^|\/)(__generated__|generated)\//;

/**
 * Why a changed file's diff starts folded: a lock file or generated code
 * (GitHub and Reviewable fold these too). `.gitattributes`' `linguist-generated`
 * decides when the repository says (`generated`, from the change list);
 * otherwise the name alone tells, so no file contents are needed. Null for
 * files to read.
 */
export function foldReason(path: string, generated: boolean | null = null): string | null {
  if (generated === true) return "生成的文件";
  if (generated === false) return null;
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (LOCK_FILES.has(name)) return "锁文件";
  if (GENERATED_NAME.test(name) || GENERATED_DIR.test(path)) return "生成的文件";
  return null;
}

/** A file's lines without their line endings. */
export function splitLines(text: string) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * Where quoted lines are now: their old place when they still read the same,
 * else the place nearest to it where they read the same, else null (changed
 * or gone).
 */
export function locate(lines: string[], quoted: string[], start: number): number | null {
  const n = quoted.length;
  if (n === 0) return null;
  const at = (i: number) => {
    for (let k = 0; k < n; k++) if (lines[i + k] !== quoted[k]) return false;
    return true;
  };
  const from = start - 1;
  if (from >= 0 && from + n <= lines.length && at(from)) return start;
  // blank lines are everywhere: they only stay where they were
  if (quoted.every((l) => l.trim() === "")) return null;
  for (let d = 1; d <= lines.length; d++) {
    const below = from + d;
    const above = from - d;
    if (below >= 0 && below + n <= lines.length && at(below)) return below + 1;
    if (above >= 0 && above + n <= lines.length && at(above)) return above + 1;
    if (below + n > lines.length && above < 0) break;
  }
  return null;
}

const SUGGESTION = /```suggestion[^\n]*\n([\s\S]*?)\n?```/g;

/** A comment's text split into prose and ```suggestion blocks (the replacement for the commented lines, as on GitHub). */
export function splitSuggestions(text: string) {
  const parts: ({ kind: "text"; text: string } | { kind: "suggestion"; code: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(SUGGESTION)) {
    const before = text.slice(last, m.index).trim();
    if (before) parts.push({ kind: "text", text: before });
    parts.push({ kind: "suggestion", code: m[1] });
    last = m.index + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) parts.push({ kind: "text", text: rest });
  return parts;
}

/** A ```suggestion block holding `code`, to start editing from. */
export function suggestionBlock(code: string) {
  return `\`\`\`suggestion\n${code.replace(/\n$/, "")}\n\`\`\``;
}

/**
 * Apply a review comment's ```suggestion block to the current file text.
 * Locates the exact quoted block (even if shifted), preserves line endings and
 * trailing newline, and returns null if the quoted code no longer matches.
 */
export function applySuggestion(
  content: string,
  comment: { start: number; code: string },
  replacement: string,
): string | null {
  const quoted = splitLines(comment.code);
  if (quoted.length === 0) return null;
  const lines = splitLines(content);
  const at = locate(lines, quoted, comment.start);
  if (at === null) return null;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailing = content.endsWith("\n");
  const replLines = replacement === "" ? [] : splitLines(replacement);
  const nextLines = [...lines.slice(0, at - 1), ...replLines, ...lines.slice(at - 1 + quoted.length)];
  if (nextLines.length === 0) return "";
  return nextLines.join(eol) + (hadTrailing ? eol : "");
}

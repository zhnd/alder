import type { PromptFormat } from "@/lib/state/preferences";

import type { ReviewComment } from "./comments-store";
import { splitSuggestions } from "./libs";

export type CommentFileGroup = { path: string; comments: ReviewComment[] };

export type CommentRoundGroup = {
  /** 1-based round number, or `0` for legacy sent/resolved comments without a round. */
  round: number;
  sentAt: number | null;
  comments: ReviewComment[];
  files: CommentFileGroup[];
  addressedCount: number;
};

/** Group comments by path preserving first-seen path order. */
export function groupCommentsByPath(list: ReviewComment[]): CommentFileGroup[] {
  const by = new Map<string, ReviewComment[]>();
  for (const c of list) {
    const arr = by.get(c.path);
    if (arr) arr.push(c);
    else by.set(c.path, [c]);
  }
  return [...by.entries()].map(([path, comments]) => ({ path, comments }));
}

/**
 * Group sent or resolved comments into review rounds (newest round first),
 * with files grouped inside each round.
 */
export function groupCommentsByRound(list: ReviewComment[]): CommentRoundGroup[] {
  const by = new Map<number, ReviewComment[]>();
  for (const c of list) {
    const key = c.round ?? 0;
    const arr = by.get(key);
    if (arr) arr.push(c);
    else by.set(key, [c]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => b - a)
    .map(([round, comments]) => {
      let sentAt: number | null = null;
      let addressedCount = 0;
      for (const c of comments) {
        if (c.sentAt && (sentAt === null || c.sentAt > sentAt)) sentAt = c.sentAt;
        if (c.addressed) addressedCount += 1;
      }
      return {
        round,
        sentAt,
        comments,
        files: groupCommentsByPath(comments),
        addressedCount,
      };
    });
}

/** The fence language for a path, by extension ("ts", "rs"); none when unknown. */
function fenceLang(path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** A fence that the quoted code cannot close early: longer than any run of backticks in it. */
function fence(code: string) {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(longest + 1);
}

function whereZh(c: ReviewComment) {
  if (c.start === 0) return "文件整体意见";
  const lines = c.start === c.end ? `第 ${c.start} 行` : `第 ${c.start}–${c.end} 行`;
  return c.side === "deletions" ? `旧代码${lines}（这次改动删掉或改写的部分）` : lines;
}

function whereEn(c: ReviewComment) {
  if (c.start === 0) return "File-level note";
  const lines = c.start === c.end ? `Line ${c.start}` : `Lines ${c.start}–${c.end}`;
  return c.side === "deletions" ? `Old code ${lines} (deleted/replaced in this diff)` : lines;
}

function compactRef(c: ReviewComment) {
  if (c.path === "") return "[General]";
  if (c.start === 0) return `@${c.path}`;
  const range = c.start === c.end ? `L${c.start}` : `L${c.start}-L${c.end}`;
  return c.side === "deletions" ? `@${c.path}#${range} (old)` : `@${c.path}#${range}`;
}

/** A comment's text for the agent: a suggestion block becomes an explicit replacement instruction. */
function instruction(c: ReviewComment, format: PromptFormat) {
  return splitSuggestions(c.text.trim())
    .map((p) => {
      if (p.kind === "text") return p.text;
      const f = fence(p.code);
      const isDelete = p.code.trim() === "";
      if (format === "en") {
        const what = isDelete ? "Suggested deletion of the lines above." : "Suggested replacement:";
        return isDelete ? what : [what, `${f}${fenceLang(c.path)}`, p.code, f].join("\n");
      }
      if (format === "compact") {
        return isDelete ? "(delete these lines)" : [`${f}${fenceLang(c.path)}`, p.code, f].join("\n");
      }
      const what = isDelete ? "建议删掉上面这几行。" : "建议把上面这几行替换成：";
      return isDelete ? what : [what, `${f}${fenceLang(c.path)}`, p.code, f].join("\n");
    })
    .join("\n");
}

/** Comments in reading order: general notes first, then by file, file-level notes before line comments, then by line. */
export function sortComments(comments: ReviewComment[]) {
  return [...comments].sort((a, b) => {
    if (a.path === "" && b.path !== "") return -1;
    if (a.path !== "" && b.path === "") return 1;
    return a.path.localeCompare(b.path) || a.start - b.start || a.createdAt - b.createdAt;
  });
}

function formatCompact(comments: ReviewComment[]) {
  const sorted = sortComments(comments);
  const out: string[] = [];
  for (const c of sorted) {
    const body = instruction(c, "compact");
    out.push(`- ${compactRef(c)}: ${body}`);
  }
  return `${out.join("\n")}\n`;
}

function formatEn(worktree: string, comments: ReviewComment[]) {
  const sorted = sortComments(comments);
  const general = sorted.filter((c) => c.path === "");
  const fileComments = sorted.filter((c) => c.path !== "");
  const files = [...new Set(fileComments.map((c) => c.path))];
  const summary =
    files.length > 0
      ? `Please address the following code review comments (${sorted.length} total across ${files.length} ${files.length === 1 ? "file" : "files"}):`
      : `Please address the following code review notes (${sorted.length} total):`;
  const out = [summary, `Worktree: ${worktree}`];
  if (fileComments.some((c) => c.start > 0)) {
    out.push(
      "Line numbers reflect the file when the comment was written; 'Old code' refers to HEAD before this diff. Match by the quoted snippet if lines have shifted.",
    );
  }
  let n = 0;
  if (general.length > 0) {
    out.push("", "## General");
    for (const c of general) {
      n++;
      out.push("", `${n}. ${instruction(c, "en")}`);
    }
  }
  for (const path of files) {
    out.push("", `## ${path}`);
    for (const c of fileComments.filter((x) => x.path === path)) {
      n++;
      if (c.start === 0) {
        out.push("", `${n}. ${whereEn(c)}:`, instruction(c, "en"));
      } else {
        const code = c.code.replace(/\n$/, "");
        const f = fence(code);
        out.push("", `${n}. ${whereEn(c)}:`, `${f}${fenceLang(path)}`, code, f, instruction(c, "en"));
      }
    }
  }
  return `${out.join("\n")}\n`;
}

/**
 * The comments as a prompt for a coding agent: where it is, general notes,
 * then each file's comments with the lines they are about quoted, so the
 * agent can find them even after the line numbers moved.
 */
export function commentsPrompt(worktree: string, comments: ReviewComment[], format: PromptFormat = "zh") {
  if (format === "compact") return formatCompact(comments);
  if (format === "en") return formatEn(worktree, comments);
  const sorted = sortComments(comments);
  const general = sorted.filter((c) => c.path === "");
  const fileComments = sorted.filter((c) => c.path !== "");
  const files = [...new Set(fileComments.map((c) => c.path))];
  const summary =
    files.length > 0
      ? `请按下面的代码审阅意见修改代码：共 ${sorted.length} 条，涉及 ${files.length} 个文件。`
      : `请按下面的代码审阅意见修改代码：共 ${sorted.length} 条整体意见。`;
  const out = [summary, `工作区：${worktree}`];
  if (fileComments.some((c) => c.start > 0)) {
    out.push(
      "行号是写评论时工作区文件里的行号；「旧代码」指改动前（HEAD）的版本。行号可能已经变了，以引用的代码为准。",
    );
  }
  let n = 0;
  if (general.length > 0) {
    out.push("", "## 整体意见");
    for (const c of general) {
      n++;
      out.push("", `${n}. ${instruction(c, "zh")}`);
    }
  }
  for (const path of files) {
    out.push("", `## ${path}`);
    for (const c of fileComments.filter((x) => x.path === path)) {
      n++;
      if (c.start === 0) {
        out.push("", `${n}. ${whereZh(c)}：`, instruction(c, "zh"));
      } else {
        const code = c.code.replace(/\n$/, "");
        const f = fence(code);
        out.push("", `${n}. ${whereZh(c)}：`, `${f}${fenceLang(path)}`, code, f, instruction(c, "zh"));
      }
    }
  }
  return `${out.join("\n")}\n`;
}

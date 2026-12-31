import type { TokenEventBase } from "@pierre/diffs/react";

import type { FileContent } from "@/api";

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Explain a side we can't render as text, or null if it is text. */
export function unrenderable(c: FileContent | null): string | null {
  if (!c || c.kind === "text") return null;
  if (c.kind === "binary") return `二进制文件（${formatSize(c.size)}）`;
  return `文件过大（${formatSize(c.size)}，上限 ${formatSize(c.limit)}）`;
}

/** Whether `path` is `base` or inside it (a folder). */
export const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** Where `path` is after `from` was renamed to `to` (itself, or something inside a renamed folder). */
export const movedPath = (path: string, from: string, to: string) =>
  isUnder(path, from) ? to + path.slice(from.length) : path;

/** How a file can be shown besides its source: images and PDFs as such, Markdown rendered. */
export type PreviewKind = "image" | "svg" | "pdf" | "markdown";

export function previewKind(path: string): PreviewKind | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  // no extension (`notes/md`), or only a leading dot (`.png`)
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"].includes(ext)) return "image";
  if (ext === "svg") return "svg";
  if (ext === "pdf") return "pdf";
  if (ext === "md" || ext === "markdown") return "markdown";
  return null;
}

/** Whether a preview kind is also text, with a source to switch to. */
export const hasSource = (kind: PreviewKind) => kind === "svg" || kind === "markdown";

/** `decodeURIComponent`, or the text as written when it is not valid percent-encoding (`100%.md`). */
export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * A link or image path in a file, as a worktree-relative path: relative to
 * the file's folder, or to the worktree root when it starts with `/` (as on
 * GitHub). Null for a link that leaves the worktree or names nothing.
 */
export function resolveRelative(fromFile: string, target: string): string | null {
  const clean = safeDecode(target.split(/[?#]/)[0]);
  if (!clean) return null;
  const parts = clean.startsWith("/") ? [] : fromFile.split("/").slice(0, -1);
  for (const seg of clean.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length ? parts.join("/") : null;
}

import type { NavLocation } from "./definition";

export function tokenClickOption(
  path: string,
  onJump: (loc: NavLocation) => void,
  onReferences?: (loc: NavLocation) => void,
  content?: string | null,
) {
  return (props: TokenEventBase, event: MouseEvent) => {
    const loc: NavLocation = {
      path,
      line: props.lineNumber,
      col: props.lineCharStart,
      token: props.tokenText,
      content,
      anchor: { x: event.clientX, y: event.clientY },
    };
    if (event.altKey && !event.metaKey && !event.ctrlKey && onReferences) {
      event.preventDefault();
      onReferences(loc);
      return;
    }
    if (!(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    onJump(loc);
  };
}

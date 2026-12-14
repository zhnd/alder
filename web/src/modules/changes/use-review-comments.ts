import type { DiffLineAnnotation, FileDiffMetadata, LineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { useEffect, useMemo } from "react";

import { useCommentDraft } from "./comment-draft-store";
import { commentStatus, isActiveComment, type ReviewComment, useComments, useCommentsStore } from "./comments-store";
import { linesOf, linesOfText, locate, splitLines } from "./libs";

/**
 * Where a file's comments sit in its diff, and adding one: a thread under the
 * last line of each commented range (and of the open draft). What a thread
 * shows, it reads itself (`components/comment-thread`), so typing in it never
 * redraws the diff. Resolved and file-level comments stay out of line threads.
 */
const NONE: ReviewComment[] = [];

export function useReviewComments(worktree: string, path: string, outdated: ReviewComment[] = NONE) {
  const all = useComments(worktree);
  const draft = useCommentDraft((s) => s.draft);
  const openDraft = useCommentDraft((s) => s.open);
  const mine = draft && draft.worktree === worktree && draft.path === path && draft.end > 0 ? draft : null;

  const annotations = useMemo(() => {
    const at = new Map<string, DiffLineAnnotation>();
    const apart = new Set(outdated.map((c) => c.id));
    for (const c of all)
      if (c.path === path && c.end > 0 && isActiveComment(c) && !apart.has(c.id))
        at.set(`${c.side}:${c.end}`, { side: c.side, lineNumber: c.end });
    if (mine) at.set(`${mine.side}:${mine.end}`, { side: mine.side, lineNumber: mine.end });
    return [...at.values()];
  }, [all, path, mine, outdated]);
  // the diff redraws only when threads appear or go away, not when their text changes
  const signature = annotations.map((a) => `${a.side}:${a.lineNumber}`).join(",");

  const onAdd = (range: SelectedLineRange, fileDiff: FileDiffMetadata) => {
    const side = range.side ?? "additions";
    // a drag across both sides of a split diff keeps to the side it started on
    const end = (range.endSide ?? side) === side ? range.end : range.start;
    const [start, last] = range.start <= end ? [range.start, end] : [end, range.start];
    openDraft({ worktree, path, side, start, end: last, code: linesOf(fileDiff, side, start, last) });
  };

  return { annotations, signature, onAdd };
}

/**
 * Source-view inline comments for any working-tree file (modified or unmodified)
 * in the Files view: anchors moved lines, separates outdated comments, and
 * supplies `LineAnnotation[]` + gutter `+` handler for `CodeView`.
 */
export function useSourceComments(worktree: string, path: string, content: string | null) {
  const all = useComments(worktree);
  const move = useCommentsStore((s) => s.move);
  const syncLineAddressed = useCommentsStore((s) => s.syncLineAddressed);
  const draft = useCommentDraft((s) => s.draft);
  const openDraft = useCommentDraft((s) => s.open);
  const mine =
    draft && draft.worktree === worktree && draft.path === path && draft.side === "additions" && draft.end > 0
      ? draft
      : null;

  const { moves, outdated, addressedSentIds } = useMemo(() => {
    const moves: { id: string; start: number; end: number }[] = [];
    const outdated: ReviewComment[] = [];
    const addressedSentIds: string[] = [];
    if (content === null) return { moves, outdated, addressedSentIds };
    const lines = splitLines(content);
    for (const c of all) {
      if (c.path !== path || c.side !== "additions" || c.start === 0 || !isActiveComment(c)) continue;
      const quoted = splitLines(c.code);
      const at = locate(lines, quoted, c.start);
      if (at === null) {
        outdated.push(c);
        if (commentStatus(c) === "sent") addressedSentIds.push(c.id);
      } else if (at !== c.start) moves.push({ id: c.id, start: at, end: at + quoted.length - 1 });
    }
    return { moves, outdated, addressedSentIds };
  }, [all, path, content]);

  useEffect(() => {
    if (moves.length > 0) move(worktree, moves);
  }, [moves, move, worktree]);

  useEffect(() => {
    if (content !== null && path) syncLineAddressed(worktree, path, addressedSentIds);
  }, [content, worktree, path, addressedSentIds, syncLineAddressed]);

  const annotations = useMemo(() => {
    const at = new Map<number, LineAnnotation>();
    const apart = new Set(outdated.map((c) => c.id));
    for (const c of all)
      if (c.path === path && c.side === "additions" && c.end > 0 && isActiveComment(c) && !apart.has(c.id))
        at.set(c.end, { lineNumber: c.end });
    if (mine) at.set(mine.end, { lineNumber: mine.end });
    return [...at.values()];
  }, [all, path, mine, outdated]);

  const signature = annotations.map((a) => String(a.lineNumber)).join(",");

  const onAdd = (range: SelectedLineRange) => {
    if (content === null) return;
    const [start, last] = range.start <= range.end ? [range.start, range.end] : [range.end, range.start];
    openDraft({ worktree, path, side: "additions", start, end: last, code: linesOfText(content, start, last) });
  };

  return { annotations, signature, outdated, onAdd };
}

/** Open a file-level comment draft (`start = 0, end = 0`) for a specific path. */
export function useOpenFileComment(worktree: string) {
  const openDraft = useCommentDraft((s) => s.open);
  return (path: string) => openDraft({ worktree, path, side: "additions", start: 0, end: 0, code: "" });
}

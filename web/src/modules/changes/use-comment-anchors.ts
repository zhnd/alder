import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { api, type FileContent, keys } from "@/api";

import { commentStatus, isActiveComment, type ReviewComment, useComments, useCommentsStore } from "./comments-store";
import { locate, splitLines } from "./libs";

const text = (c: FileContent | null | undefined) => (c?.kind === "text" ? splitLines(c.content) : null);

/**
 * Keep a file's active line comments on their code as the agent edits it
 * (Phabricator, GitHub "outdated"): a comment whose quoted lines moved follows
 * them to the nearest place they read the same; one whose lines changed or went
 * away is outdated, shown apart from the diff with what it quoted. Reads the
 * file's diff against HEAD (the review's own query, so no extra request).
 */
export function useCommentAnchors(worktree: string, path: string, oldPath: string | null) {
  const all = useComments(worktree);
  const move = useCommentsStore((s) => s.move);
  const syncLineAddressed = useCommentsStore((s) => s.syncLineAddressed);
  const diff = useQuery({
    queryKey: keys.diff(worktree, path),
    queryFn: () => api.diff(worktree, path, oldPath),
    enabled: path !== "",
  });

  const { moves, outdated, addressedSentIds } = useMemo(() => {
    const moves: { id: string; start: number; end: number }[] = [];
    const outdated: ReviewComment[] = [];
    const addressedSentIds: string[] = [];
    if (!diff.data) return { moves, outdated, addressedSentIds };
    const sides = { additions: text(diff.data.new), deletions: text(diff.data.old) };
    for (const c of all) {
      if (c.path !== path || c.start === 0 || !isActiveComment(c)) continue;
      const lines = sides[c.side];
      if (!lines) continue;
      const quoted = splitLines(c.code);
      const at = locate(lines, quoted, c.start);
      if (at === null) {
        outdated.push(c);
        if (commentStatus(c) === "sent") addressedSentIds.push(c.id);
      } else if (at !== c.start) moves.push({ id: c.id, start: at, end: at + quoted.length - 1 });
    }
    return { moves, outdated, addressedSentIds };
  }, [all, path, diff.data]);

  useEffect(() => {
    if (moves.length > 0) move(worktree, moves);
  }, [moves, move, worktree]);

  useEffect(() => {
    if (diff.data && path) syncLineAddressed(worktree, path, addressedSentIds);
  }, [diff.data, worktree, path, addressedSentIds, syncLineAddressed]);

  return outdated;
}

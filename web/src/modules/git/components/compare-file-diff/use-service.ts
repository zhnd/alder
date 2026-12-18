import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo } from "react";

import { api, keys } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { useReviewedPaths } from "@/modules/changes/reviewed-store";
import { useMarkReviewed } from "@/modules/changes/use-mark-reviewed";
import { useOpenFileComment, useReviewComments } from "@/modules/changes/use-review-comments";
import type { DiffComments, DiffSource } from "@/modules/files/components/diff-viewer";

import { NULL_OID } from "../../constants";
import { blobId } from "../../libs";
import { useCloseDetail, useOpenCommit } from "../../navigation";
import type { Props } from "./types";

const NO_OUTDATED: never[] = [];

export function useService({ worktree, base, target, mode, committedOnly, path }: Props) {
  const navigate = useNavigate();
  const onOpenFile = (p: string) => navigate({ detailPath: p });
  const openCommit = useOpenCommit();
  const onOpenCommit = (other: string) => openCommit(other);
  const onClose = useCloseDetail();
  const qc = useQueryClient();
  const withUncommitted = !committedOnly && !target;
  const comparison = useQuery({
    queryKey: keys.compare(worktree, base, withUncommitted, target, mode),
    queryFn: () => api.compare(worktree, base, withUncommitted, target, mode),
  });
  const files = comparison.data?.files ?? [];
  const index = files.findIndex((f) => f.path === path);
  const file = index >= 0 ? files[index] : undefined;

  // Working-tree review marks and agent comments only apply when comparing against the current worktree/HEAD
  const canReview = !target;
  const reviewedList = useReviewedPaths(worktree);
  const isReviewed = canReview && reviewedList.includes(path);
  const markReviewed = useMarkReviewed(worktree);

  const source = useMemo(
    (): DiffSource => ({
      queryKey: ["compareFileDiff", worktree, base, target ?? "", mode, withUncommitted, path],
      load: async () => {
        const d = await qc.fetchQuery({
          queryKey: keys.compare(worktree, base, withUncommitted, target, mode),
          queryFn: () => api.compare(worktree, base, withUncommitted, target, mode),
        });
        const f = d.files.find((x) => x.path === path);
        if (!f) throw new Error(`和 ${base} 相比，这个文件没有改动`);
        const old = NULL_OID.test(f.old_oid) ? null : f.old_oid;
        // an all-zero new id is the working tree (uncommitted), unless the file is gone
        const next = f.status === "D" ? null : NULL_OID.test(f.new_oid) ? "worktree" : f.new_oid;
        return api.blobDiff(worktree, path, f.old_path, { old, new: next });
      },
      // an all-zero id is a side that does not exist, or (compared with uncommitted changes) the worktree
      images: file && { old: blobId(file.old_oid), new: blobId(file.new_oid) },
    }),
    [qc, worktree, base, target, mode, withUncommitted, path, file],
  );

  const step = (dir: 1 | -1) => {
    const next = files[index + dir];
    if (next) onOpenFile(next.path);
  };

  const toggleReviewed = () => {
    if (!canReview || !file) return;
    if (isReviewed) {
      markReviewed(path, file.old_path, false);
      return;
    }
    markReviewed(path, file.old_path, true);
    const done = new Set([...reviewedList, path]);
    for (let offset = 1; offset <= files.length; offset++) {
      const next = files[(Math.max(index, -1) + offset) % files.length];
      if (!done.has(next.path)) {
        onOpenFile(next.path);
        return;
      }
    }
  };

  // Review comments on the new side so users can review and comment on a full agent branch
  const openFileComment = useOpenFileComment(worktree);
  const review = useReviewComments(worktree, path, NO_OUTDATED);
  const comments = useMemo(
    (): Omit<DiffComments, "render"> | undefined =>
      canReview && file && file.status !== "D"
        ? {
            annotations: review.annotations.filter((a) => a.side === "additions"),
            signature: `compare:${review.signature}`,
            onAdd: (range, fileDiff) => {
              if ((range.side ?? "additions") === "additions") review.onAdd(range, fileDiff);
            },
          }
        : undefined,
    [canReview, file, review],
  );

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const target = e.composedPath()[0] ?? e.target;
    const typing =
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null);
    if (typing) return;
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      step(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return;
    if (e.key === "]") {
      e.preventDefault();
      step(1);
    } else if (e.key === "[") {
      e.preventDefault();
      step(-1);
    } else if (e.key.toLowerCase() === "r" && canReview) {
      e.preventDefault();
      toggleReviewed();
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return {
    onOpenCommit,
    onClose,
    canReview,
    withUncommitted,
    comparison,
    files,
    index,
    file,
    source,
    step,
    isReviewed,
    toggleReviewed,
    comments,
    onAddFileComment: () => openFileComment(path),
  };
}

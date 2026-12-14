import { useCommentDraft } from "../../comment-draft-store";
import { isActiveComment, isFileComment, useComments, useCommentsStore } from "../../comments-store";
import type { FileCommentsBannerProps } from "./types";

export function useService({ worktree, path }: FileCommentsBannerProps) {
  const all = useComments(worktree);
  const draft = useCommentDraft((s) => s.draft);
  const closeDraft = useCommentDraft((s) => s.close);
  const add = useCommentsStore((s) => s.add);

  const items = all.filter((c) => c.path === path && isFileComment(c) && isActiveComment(c));
  const writing = draft && draft.worktree === worktree && draft.path === path && draft.start === 0 ? draft : null;

  const saveDraft = (text: string) => {
    if (!writing) return;
    add(worktree, {
      id: crypto.randomUUID(),
      path,
      side: "additions",
      start: 0,
      end: 0,
      text,
      code: "",
      createdAt: Date.now(),
      status: "pending",
    });
    closeDraft();
  };

  return { items, writing, saveDraft, closeDraft };
}

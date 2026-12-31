"use client";

import { useCommentDraft } from "../../comment-draft-store";
import { CommentCard } from "../comment-card";
import { CommentEditor } from "../comment-editor";
import type { CommentThreadProps } from "./types";
import { useService } from "./use-service";

/** The comments under one line of the diff, and the new one being written there. */
export function CommentThread(props: CommentThreadProps) {
  const { worktree, side } = props;
  const { here, writing, draftLines, saveDraft, closeDraft } = useService(props);
  const setDraftText = useCommentDraft((s) => s.setText);
  if (here.length === 0 && !writing) return null;
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      {here.map((comment) => (
        <CommentCard key={comment.id} worktree={worktree} comment={comment} />
      ))}
      {writing && (
        <div className="rounded-md border bg-island px-3 py-2 font-sans">
          <p className="mb-1.5 text-[11.5px] text-muted-foreground">
            评论{side === "deletions" ? "旧代码" : ""}
            {draftLines}
          </p>
          <CommentEditor
            initial={writing.text ?? ""}
            onChange={setDraftText}
            submitLabel="评论"
            code={writing.code}
            onSave={saveDraft}
            onCancel={closeDraft}
          />
        </div>
      )}
    </div>
  );
}

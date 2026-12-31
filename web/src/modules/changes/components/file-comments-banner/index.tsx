"use client";

import { MessageSquare } from "lucide-react";

import { useCommentDraft } from "../../comment-draft-store";
import { CommentCard } from "../comment-card";
import { CommentEditor } from "../comment-editor";
import type { FileCommentsBannerProps } from "./types";
import { useService } from "./use-service";

/** Active file-level comments (and an open file-level comment draft) shown below the viewer header. */
export function FileCommentsBanner(props: FileCommentsBannerProps) {
  const { worktree } = props;
  const { items, writing, saveDraft, closeDraft } = useService(props);
  const setDraftText = useCommentDraft((s) => s.setText);
  if (items.length === 0 && !writing) return null;
  return (
    <div className="max-h-48 shrink-0 overflow-y-auto border-b border-border/70 bg-chrome/35 px-4 py-2">
      <div className="flex flex-col gap-2">
        {items.length > 0 && (
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <MessageSquare className="size-3 text-signal" />
            <span>{items.length} 条文件整体意见</span>
          </div>
        )}
        {items.map((c) => (
          <CommentCard key={c.id} worktree={worktree} comment={c} />
        ))}
        {writing && (
          <div className="rounded-md border bg-island px-3 py-2 font-sans">
            <p className="mb-1.5 text-[11.5px] text-muted-foreground">添加文件整体意见</p>
            <CommentEditor
              initial={writing.text ?? ""}
              onChange={setDraftText}
              submitLabel="评论"
              onSave={saveDraft}
              onCancel={closeDraft}
            />
          </div>
        )}
      </div>
    </div>
  );
}

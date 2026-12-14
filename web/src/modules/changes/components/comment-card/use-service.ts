import { useState } from "react";
import { toast } from "sonner";

import { usePreferences } from "@/lib/state/preferences";

import { commentsPrompt } from "../../comment-prompt";
import { commentStatus, isFileComment, isGeneralComment, useCommentsStore } from "../../comments-store";
import { splitSuggestions } from "../../libs";
import type { CommentCardProps } from "./types";

export function useService({ worktree, comment }: CommentCardProps) {
  const [editing, setEditing] = useState(false);
  const edit = useCommentsStore((s) => s.edit);
  const remove = useCommentsStore((s) => s.remove);
  const setStatus = useCommentsStore((s) => s.setStatus);
  const promptFormat = usePreferences((s) => s.promptFormat);
  const status = commentStatus(comment);

  const lines = isGeneralComment(comment)
    ? "全局意见"
    : isFileComment(comment)
      ? "文件整体意见"
      : comment.start === comment.end
        ? `第 ${comment.start} 行`
        : `第 ${comment.start}–${comment.end} 行`;

  const copySingle = async () => {
    try {
      await navigator.clipboard.writeText(commentsPrompt(worktree, [comment], promptFormat));
      toast.success("已复制此条评论");
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const toggleResolved = () => {
    setStatus(worktree, comment.id, status === "resolved" ? "pending" : "resolved");
  };

  return {
    editing,
    status,
    startEditing: () => setEditing(true),
    cancelEditing: () => setEditing(false),
    save: (text: string) => {
      edit(worktree, comment.id, text);
      setEditing(false);
    },
    remove: () => remove(worktree, comment.id),
    copySingle,
    toggleResolved,
    parts: splitSuggestions(comment.text),
    lines,
    hasCode: comment.start > 0,
  };
}

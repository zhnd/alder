import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { ApiError, api, keys } from "@/api";
import { usePreferences } from "@/lib/state/preferences";

import { commentsPrompt } from "../../comment-prompt";
import { commentStatus, isFileComment, isGeneralComment, useCommentsStore } from "../../comments-store";
import { applySuggestion, splitSuggestions } from "../../libs";
import type { CommentCardProps } from "./types";

export function useService({ worktree, comment, outdated }: CommentCardProps) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [applying, setApplying] = useState(false);
  const edit = useCommentsStore((s) => s.edit);
  const remove = useCommentsStore((s) => s.remove);
  const setStatus = useCommentsStore((s) => s.setStatus);
  const promptFormat = usePreferences((s) => s.promptFormat);
  const status = commentStatus(comment);
  const hasCode = comment.start > 0;
  const canApplySuggestion =
    hasCode && !outdated && !!comment.path && comment.side === "additions" && status !== "resolved";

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

  const applyCode = async (replacement: string) => {
    if (!canApplySuggestion || applying) return;
    setApplying(true);
    const refresh = () => {
      qc.invalidateQueries({ queryKey: keys.file(worktree, comment.path) });
      qc.invalidateQueries({ queryKey: keys.diff(worktree, comment.path) });
      qc.invalidateQueries({ queryKey: keys.changes(worktree) });
      qc.invalidateQueries({ queryKey: ["diff", worktree, comment.path] });
    };
    try {
      const file = await api.file(worktree, comment.path);
      if (file?.kind !== "text" || file.lossy || file.symlink) {
        toast.error("该文件不支持直接应用修改");
        return;
      }
      const before = file.content;
      const after = applySuggestion(before, comment, replacement);
      if (after === null) {
        toast.error("原代码已变化，无法直接应用修改");
        return;
      }
      if (after === before) {
        setStatus(worktree, comment.id, "resolved");
        toast.success("代码已是目标内容，已标为已解决");
        return;
      }
      await api.writeFile(worktree, comment.path, after, before);
      const prevStatus = status;
      setStatus(worktree, comment.id, "resolved");
      refresh();
      toast.success("已应用修改建议并标为已解决", {
        action: {
          label: "撤销",
          onClick: () => {
            void api
              .writeFile(worktree, comment.path, before, after)
              .then(() => {
                setStatus(worktree, comment.id, prevStatus);
                refresh();
              })
              .catch((err) => {
                toast.error(
                  err instanceof ApiError && err.code === "file_changed"
                    ? "文件已在磁盘上变更，无法撤销"
                    : "无法撤销修改",
                );
              });
          },
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "file_changed") {
        toast.error("文件已在磁盘上变更，未写入修改");
        refresh();
      } else {
        toast.error("应用修改失败", { description: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setApplying(false);
    }
  };

  return {
    editing,
    applying,
    canApplySuggestion,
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
    applyCode: (code: string) => void applyCode(code),
    parts: splitSuggestions(comment.text),
    lines,
    hasCode,
  };
}

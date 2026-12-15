import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { api, type Change, keys } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useDiffNav } from "@/modules/files/diff-nav-store";
import { useOpenFile } from "@/modules/files/navigation";
import { useSideBar } from "@/modules/workbench/side-bar-store";
import { useOpenWorktree } from "@/modules/workbench/worktree";

import { useChangesView } from "../../changes-view-store";
import { commentsPrompt, sortComments } from "../../comment-prompt";
import {
  type CommentStatus,
  commentStatus,
  groupCommentsByPath,
  groupCommentsByRound,
  type ReviewComment,
  useComments,
  useCommentsStore,
} from "../../comments-store";
import { useReview } from "../../navigation";

export function useService(docked = false) {
  const worktree = useOpenWorktree();
  const pathname = usePathname();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const comments = useComments(worktree);
  const add = useCommentsStore((s) => s.add);
  const markSent = useCommentsStore((s) => s.markSent);
  const setStatus = useCommentsStore((s) => s.setStatus);
  const setStatusMany = useCommentsStore((s) => s.setStatusMany);
  const restoreStatuses = useCommentsStore((s) => s.restoreStatuses);
  const remove = useCommentsStore((s) => s.remove);
  const clearAction = useCommentsStore((s) => s.clear);
  const clearStatus = useCommentsStore((s) => s.clearStatus);
  const restore = useCommentsStore((s) => s.restore);

  const promptFormat = usePreferences((s) => s.promptFormat);

  const review = useReview();
  const openFile = useOpenFile();

  const dockInSidebar = () => {
    setOpen(false);
    useChangesView.getState().setSidebarTab(worktree, "comments");
    useSideBar.getState().show();
    if (pathname !== "/changes") navigate({}, "/changes");
  };

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<CommentStatus>("pending");
  const [writingGeneral, setWritingGeneral] = useState(false);
  // comments left out of the next copy; all pending go by default
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [worktreeFor, setWorktreeFor] = useState(worktree);
  if (worktreeFor !== worktree) {
    setWorktreeFor(worktree);
    setOpen(false);
    setTab("pending");
    setWritingGeneral(false);
    setSkipped(new Set());
  }

  const pending = sortComments(comments.filter((c) => commentStatus(c) === "pending"));
  const sent = sortComments(comments.filter((c) => commentStatus(c) === "sent"));
  const resolved = sortComments(comments.filter((c) => commentStatus(c) === "resolved"));

  // Auto-pick a non-empty tab when opening if current tab has nothing
  const activeTab: CommentStatus =
    tab === "pending" && pending.length === 0 && !writingGeneral
      ? sent.length > 0
        ? "sent"
        : resolved.length > 0
          ? "resolved"
          : "pending"
      : tab === "sent" && sent.length === 0
        ? pending.length > 0
          ? "pending"
          : resolved.length > 0
            ? "resolved"
            : "pending"
        : tab === "resolved" && resolved.length === 0
          ? pending.length > 0
            ? "pending"
            : sent.length > 0
              ? "sent"
              : "pending"
          : tab;

  const list = activeTab === "pending" ? pending : activeTab === "sent" ? sent : resolved;
  const chosen = pending.filter((c) => !skipped.has(c.id));

  const toggle = (id: string) => {
    const next = new Set(skipped);
    if (!next.delete(id)) next.add(id);
    setSkipped(next);
  };

  const groups = groupCommentsByPath(list);
  const rounds = activeTab === "pending" ? [] : groupCommentsByRound(list);
  const addressedSent = sent.filter((c) => c.addressed);

  const snapshotOf = (items: ReviewComment[]) =>
    items.map((c) => ({ id: c.id, status: c.status, sentAt: c.sentAt, round: c.round, addressed: c.addressed }));

  const saveGeneral = (text: string) => {
    add(worktree, {
      id: crypto.randomUUID(),
      path: "",
      side: "additions",
      start: 0,
      end: 0,
      text,
      code: "",
      createdAt: Date.now(),
      status: "pending",
    });
    setWritingGeneral(false);
    setTab("pending");
  };

  /** Copy selected pending comments as a prompt and move them to "sent" (awaiting verification). */
  const copyPending = async () => {
    if (chosen.length === 0) return;
    const text = commentsPrompt(worktree, chosen, promptFormat);
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
      return;
    }
    const prev = snapshotOf(chosen);
    const nextRound = comments.reduce((m, c) => Math.max(m, c.round ?? 0), 0) + 1;
    markSent(
      worktree,
      chosen.map((c) => c.id),
    );
    // Automatically snapshot a turn checkpoint so the next round can diff against this send point.
    void api
      .checkpointCreate(worktree, `第 ${nextRound} 轮发送`)
      .then(() => qc.invalidateQueries({ queryKey: keys.checkpoints(worktree) }))
      .catch(() => {});
    setOpen(false);
    toast.success(`已复制 ${chosen.length} 条评论，粘贴给 agent 即可`, {
      description: "已移入「待验证」，agent 改完后可逐条核验",
      action: { label: "撤销", onClick: () => restoreStatuses(worktree, prev) },
    });
  };

  /** Re-copy a batch of sent comments (all sent or one round). */
  const copyBatch = async (items: ReviewComment[], label: string) => {
    if (items.length === 0) return;
    const text = commentsPrompt(worktree, items, promptFormat);
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`已重新复制${label}（${items.length} 条）`);
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const copySent = () => copyBatch(sent, "待验证评论");
  const copyRound = (items: ReviewComment[], round: number) =>
    copyBatch(items, round > 0 ? `第 ${round} 轮评论` : "该批评论");

  const copySingle = async (c: ReviewComment) => {
    try {
      await navigator.clipboard.writeText(commentsPrompt(worktree, [c], promptFormat));
      toast.success("已复制此条评论");
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const resolveBatch = (items: ReviewComment[], label: string) => {
    if (items.length === 0) return;
    const prev = snapshotOf(items);
    setStatusMany(
      worktree,
      items.map((c) => c.id),
      "resolved",
    );
    toast.success(`已将${label}（${items.length} 条）标为已解决`, {
      action: { label: "撤销", onClick: () => restoreStatuses(worktree, prev) },
    });
  };

  const resolveAllSent = () => resolveBatch(sent, "全部待验评论");
  const resolveRound = (items: ReviewComment[], round: number) =>
    resolveBatch(items, round > 0 ? `第 ${round} 轮评论` : "该批评论");
  const resolveAddressed = () => resolveBatch(addressedSent, "可能已处理的评论");

  const clearResolved = () => {
    if (resolved.length === 0) return;
    const was = resolved;
    clearStatus(worktree, "resolved");
    toast(`已清空 ${was.length} 条已解决评论`, {
      action: { label: "撤销", onClick: () => restore(worktree, was) },
    });
  };

  const clearAll = () => {
    if (comments.length === 0) return;
    const was = comments;
    clearAction(worktree);
    toast(`已删除全部 ${was.length} 条评论`, {
      action: { label: "撤销", onClick: () => restore(worktree, was) },
    });
  };

  const isChangedFile = (path: string) => {
    const cached = qc.getQueryData<Change[]>(keys.changes(worktree));
    return cached?.some((c) => c.path === path) ?? false;
  };

  const showFile = (path: string) => {
    if (!path) return;
    if (!docked) setOpen(false);
    if (isChangedFile(path)) review(path);
    else openFile(path);
  };

  const showComment = (comment: ReviewComment) => {
    if (!comment.path) return;
    if (!docked) setOpen(false);
    if (isChangedFile(comment.path)) {
      if (comment.start > 0) useDiffNav.getState().jumpTo(comment.path, comment.start, comment.side);
      review(comment.path, comment.side === "additions" ? "changes" : "staged");
    } else {
      openFile(comment.path, comment.start > 0 ? comment.start : null);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setWritingGeneral(false);
  };

  return {
    total: comments.length,
    pendingCount: pending.length,
    sentCount: sent.length,
    resolvedCount: resolved.length,
    activeTab,
    setTab,
    chosen: chosen.length,
    skipped,
    toggle,
    groups,
    rounds,
    addressedSentCount: addressedSent.length,
    open,
    onOpenChange,
    writingGeneral,
    setWritingGeneral,
    saveGeneral,
    dockInSidebar,
    copyPending,
    copySent,
    copyRound,
    copySingle,
    resolveAllSent,
    resolveRound,
    resolveAddressed,
    clearResolved,
    clearAll,
    markResolved: (id: string) => setStatus(worktree, id, "resolved"),
    reopenPending: (id: string) => setStatus(worktree, id, "pending"),
    removeOne: (id: string) => remove(worktree, id),
    showFile,
    showComment,
  };
}

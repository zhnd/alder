import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { api, type Change, keys } from "@/api";
import { useNavigate } from "@/lib/state/location";
import { usePreferences } from "@/lib/state/preferences";
import { useDiffNav } from "@/modules/files/diff-nav-store";
import { CLOSE_DETAIL, useOpenFile } from "@/modules/files/navigation";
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

function pickDefaultTab(pending: number, sent: number, resolved: number): CommentStatus {
  if (pending > 0) return "pending";
  if (sent > 0) return "sent";
  if (resolved > 0) return "resolved";
  return "pending";
}

export function useService(docked = false) {
  const worktree = useOpenWorktree();
  const pathname = usePathname();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const comments = useComments(worktree);
  const add = useCommentsStore((s) => s.add);
  const edit = useCommentsStore((s) => s.edit);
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
    if (pathname !== "/changes") navigate({ ...CLOSE_DETAIL }, "/changes");
    else navigate({ ...CLOSE_DETAIL });
  };

  const pending = sortComments(comments.filter((c) => commentStatus(c) === "pending"));
  const sent = sortComments(comments.filter((c) => commentStatus(c) === "sent"));
  const resolved = sortComments(comments.filter((c) => commentStatus(c) === "resolved"));

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<CommentStatus>(() => pickDefaultTab(pending.length, sent.length, resolved.length));
  const [writingGeneral, setWritingGeneral] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // comments left out of the next copy; all pending go by default
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [worktreeFor, setWorktreeFor] = useState(worktree);
  if (worktreeFor !== worktree) {
    setWorktreeFor(worktree);
    setOpen(false);
    setTab(pickDefaultTab(pending.length, sent.length, resolved.length));
    setWritingGeneral(false);
    setEditingId(null);
    setSkipped(new Set());
  }

  const activeTab = tab;
  const list = activeTab === "pending" ? pending : activeTab === "sent" ? sent : resolved;
  const chosen = pending.filter((c) => !skipped.has(c.id));

  const toggle = (id: string) => {
    const next = new Set(skipped);
    if (!next.delete(id)) next.add(id);
    setSkipped(next);
  };

  const toggleSelectAll = () => {
    if (chosen.length === pending.length) {
      setSkipped(new Set(pending.map((c) => c.id)));
    } else {
      setSkipped(new Set());
    }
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

  const saveEdit = (id: string, text: string) => {
    edit(worktree, id, text);
    setEditingId(null);
  };

  /** Copy selected pending comments to clipboard WITHOUT changing their status. */
  const copyPendingOnly = async () => {
    if (chosen.length === 0) return;
    const text = commentsPrompt(worktree, chosen, promptFormat);
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`已复制 ${chosen.length} 条评论到剪贴板`, {
        description: "仅复制，状态仍保留在「待发」",
      });
    } catch (e) {
      toast.error("无法写入剪贴板", { description: e instanceof Error ? e.message : String(e) });
    }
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
    let createdCheckpointId: string | null = null;
    void api
      .checkpointCreate(worktree, `第 ${nextRound} 轮复制`)
      .then((cp) => {
        createdCheckpointId = cp.id;
        qc.invalidateQueries({ queryKey: keys.checkpoints(worktree) });
      })
      .catch(() => {});
    setOpen(false);
    toast.success(`已复制 ${chosen.length} 条评论到剪贴板（已移入「待验」）`, {
      description: "粘贴给 agent 修改后可逐条核验；如暂未派发可点撤销退回「待发」",
      action: {
        label: "撤销",
        onClick: () => {
          restoreStatuses(worktree, prev);
          if (createdCheckpointId) {
            void api
              .checkpointDrop(worktree, createdCheckpointId)
              .then(() => qc.invalidateQueries({ queryKey: keys.checkpoints(worktree) }))
              .catch(() => {});
          }
        },
      },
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

  const removeOne = (comment: ReviewComment) => {
    remove(worktree, comment.id);
    if (editingId === comment.id) setEditingId(null);
    toast("已删除评论", {
      action: { label: "撤销", onClick: () => restore(worktree, [comment]) },
    });
  };

  const findChangedEntry = (path: string): Change | undefined => {
    const cached = qc.getQueryData<Change[]>(keys.changes(worktree));
    return cached?.find((c) => c.path === path || c.old_path === path);
  };

  const showFile = (path: string) => {
    if (!path) return;
    if (!docked) setOpen(false);
    const hit = findChangedEntry(path);
    if (hit) {
      const view = useChangesView.getState();
      view.unfold(worktree, hit.path);
      view.reveal(worktree, hit.path, hit.kind === "conflicted" ? "merge" : hit.unstaged ? "changes" : "staged");
      review(hit.path);
    } else {
      openFile(path);
    }
  };

  const showComment = (comment: ReviewComment) => {
    if (!comment.path) return;
    if (!docked) setOpen(false);
    const hit = findChangedEntry(comment.path);
    if (hit) {
      const view = useChangesView.getState();
      const ws = view.byWorktree[worktree];
      // Exit checkpoint view if active so the comment's file is guaranteed visible in HEAD changes
      if (ws?.checkpointId) view.setCheckpointId(worktree, null);
      // Deletion comments anchor to HEAD lines, so show full diff rather than since-review diff
      if (comment.side === "deletions") view.setWholeChange(worktree, true);
      view.setCombinedPart(worktree, false);
      view.unfold(worktree, hit.path);
      const targetGroup =
        hit.kind === "conflicted"
          ? "merge"
          : comment.side === "deletions" && hit.staged && !hit.unstaged
            ? "staged"
            : hit.unstaged
              ? "changes"
              : "staged";
      view.reveal(worktree, hit.path, targetGroup);
      if (comment.start > 0) useDiffNav.getState().jumpTo(hit.path, comment.start, comment.side);
      review(hit.path, targetGroup);
    } else {
      openFile(comment.path, comment.start > 0 ? comment.start : null);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      // Auto-select a non-empty tab only on opening, never overriding explicit user clicks
      const currentListEmpty =
        (tab === "pending" && pending.length === 0) ||
        (tab === "sent" && sent.length === 0) ||
        (tab === "resolved" && resolved.length === 0);
      if (currentListEmpty) setTab(pickDefaultTab(pending.length, sent.length, resolved.length));
    } else {
      setWritingGeneral(false);
      setEditingId(null);
    }
  };

  return {
    total: comments.length,
    pendingCount: pending.length,
    sentCount: sent.length,
    resolvedCount: resolved.length,
    activeTab,
    setTab,
    chosen: chosen.length,
    allSelected: pending.length > 0 && chosen.length === pending.length,
    toggleSelectAll,
    skipped,
    toggle,
    groups,
    rounds,
    addressedSentCount: addressedSent.length,
    open,
    onOpenChange,
    writingGeneral,
    setWritingGeneral,
    editingId,
    startEdit: (id: string) => setEditingId(id),
    cancelEdit: () => setEditingId(null),
    saveEdit,
    isEditingAny: writingGeneral || editingId !== null,
    saveGeneral,
    dockInSidebar,
    copyPendingOnly,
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
    removeOne,
    showFile,
    showComment,
  };
}

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { sharedStorage } from "@/lib/state/storage";
import { type ByWorktree, patchWorktree } from "@/lib/state/worktrees";

/** Lifecycle of a review comment: pending (to send), sent (awaiting verification), or resolved. */
export type CommentStatus = "pending" | "sent" | "resolved";

/**
 * Signal that the agent edited code after a comment was sent:
 * - `"lines"`: the exact commented lines no longer appear unchanged in the file;
 * - `"file"`: the file containing the comment changed on disk since `sentAt`.
 */
export type AddressedKind = "file" | "lines";

/** A review comment on lines, a whole file (`start === 0`), or the whole worktree (`path === ""`), for the agent. */
export type ReviewComment = {
  id: string;
  /** Root-relative file path, or `""` for a worktree-wide general comment. */
  path: string;
  /** New code (the worktree) or old code (HEAD, deleted lines). */
  side: "additions" | "deletions";
  /** First and last line commented on, on that side (`0` for file-level or general comments). */
  start: number;
  end: number;
  text: string;
  /** The lines as they read when the comment was written: quoted to the agent, and compared to notice the code moved. */
  code: string;
  createdAt: number;
  /** Omitted in older saved files: treated as `"pending"`. */
  status?: CommentStatus;
  /** Epoch ms when the comment was last copied/sent to an agent. */
  sentAt?: number;
  /** 1-based review round assigned when copied/sent as a batch to an agent. */
  round?: number;
  /** Automatic signal that the agent edited this comment's file or lines after it was sent. */
  addressed?: AddressedKind;
};

/** Status of a comment, defaulting legacy entries without `status` to `"pending"`. */
export const commentStatus = (c: Pick<ReviewComment, "status">): CommentStatus => c.status ?? "pending";

/** Unresolved comments (pending or sent, still awaiting action/verification). */
export const isActiveComment = (c: Pick<ReviewComment, "status">): boolean => commentStatus(c) !== "resolved";

/** Pending comments not yet sent to the agent. */
export const isPendingComment = (c: Pick<ReviewComment, "status">): boolean => commentStatus(c) === "pending";

/** Whether a comment targets a whole file rather than specific lines. */
export const isFileComment = (c: Pick<ReviewComment, "path" | "start">): boolean => c.path !== "" && c.start === 0;

/** Whether a comment targets the whole worktree rather than a specific file. */
export const isGeneralComment = (c: Pick<ReviewComment, "path">): boolean => c.path === "";

export {
  type CommentFileGroup,
  type CommentRoundGroup,
  groupCommentsByPath,
  groupCommentsByRound,
} from "./comment-prompt";

export type StatusSnapshot = {
  id: string;
  status?: CommentStatus;
  sentAt?: number;
  round?: number;
  addressed?: AddressedKind;
};

type CommentsState = { comments: ReviewComment[] };

const INITIAL: CommentsState = { comments: [] };

type CommentsStore = {
  byWorktree: ByWorktree<CommentsState>;
  add: (worktree: string, comment: ReviewComment) => void;
  edit: (worktree: string, id: string, text: string) => void;
  remove: (worktree: string, id: string) => void;
  /** The commented lines were found elsewhere in the file (the agent moved them): follow them. */
  move: (worktree: string, moves: { id: string; start: number; end: number }[]) => void;
  /** Mark copied comments as sent to the agent (awaiting verification), assigning the next round. */
  markSent: (worktree: string, ids: string[]) => void;
  /** Record that the agent modified these files on disk so matching sent comments surface as possibly addressed. */
  markFileTouched: (worktree: string, paths: string[]) => void;
  /** Sync exact line-level addressed signals for sent line comments on `path`. */
  syncLineAddressed: (worktree: string, path: string, outdatedSentIds: string[]) => void;
  /** Change one comment's lifecycle status. */
  setStatus: (worktree: string, id: string, status: CommentStatus) => void;
  /** Change several comments' lifecycle status at once. */
  setStatusMany: (worktree: string, ids: string[], status: CommentStatus) => void;
  /** Revert status changes (e.g. undo after copying to the agent). */
  restoreStatuses: (worktree: string, snapshots: StatusSnapshot[]) => void;
  clear: (worktree: string) => void;
  /** Remove every comment with a given status (e.g. clear all resolved comments). */
  clearStatus: (worktree: string, status: CommentStatus) => void;
  /** Remove several at once. */
  removeMany: (worktree: string, ids: string[]) => void;
  /** Put back comments that were cleared (undo). */
  restore: (worktree: string, comments: ReviewComment[]) => void;
};

/**
 * Review comments per worktree, across Changes, Files, and Compare views.
 * Saved by the app and shared by every window (persist writes the whole store,
 * so a window holding an old copy would drop comments written in another).
 */
const shared = sharedStorage("changes-comments");

export const useCommentsStore = create<CommentsStore>()(
  persist(
    (set, get) => {
      const update = (worktree: string, patch: (s: CommentsState) => CommentsState | null) => {
        const next = patch(get().byWorktree[worktree] ?? INITIAL);
        if (!next) return;
        const byWorktree = patchWorktree(get().byWorktree, worktree, INITIAL, () => next);
        if (byWorktree) set({ byWorktree });
      };
      return {
        byWorktree: {},
        add: (worktree, comment) => update(worktree, (s) => ({ comments: [...s.comments, comment] })),
        edit: (worktree, id, text) =>
          update(worktree, (s) => {
            const c = s.comments.find((x) => x.id === id);
            if (!c || c.text === text) return null;
            return { comments: s.comments.map((x) => (x.id === id ? { ...x, text } : x)) };
          }),
        move: (worktree, moves) =>
          update(worktree, (s) => {
            const to = new Map(moves.map((m) => [m.id, m]));
            let changed = false;
            const comments = s.comments.map((c) => {
              const m = to.get(c.id);
              if (!m || (m.start === c.start && m.end === c.end)) return c;
              changed = true;
              return { ...c, start: m.start, end: m.end };
            });
            return changed ? { comments } : null;
          }),
        markSent: (worktree, ids) =>
          update(worktree, (s) => {
            if (ids.length === 0) return null;
            const target = new Set(ids);
            const now = Date.now();
            const nextRound = s.comments.reduce((m, c) => Math.max(m, c.round ?? 0), 0) + 1;
            let changed = false;
            const comments = s.comments.map((c) => {
              if (!target.has(c.id)) return c;
              changed = true;
              return { ...c, status: "sent" as const, sentAt: now, round: nextRound, addressed: undefined };
            });
            return changed ? { comments } : null;
          }),
        markFileTouched: (worktree, paths) =>
          update(worktree, (s) => {
            if (paths.length === 0) return null;
            const touched = new Set(paths);
            let changed = false;
            const comments = s.comments.map((c) => {
              if (commentStatus(c) !== "sent" || !c.path || !touched.has(c.path) || c.addressed) return c;
              changed = true;
              return { ...c, addressed: "file" as const };
            });
            return changed ? { comments } : null;
          }),
        syncLineAddressed: (worktree, path, outdatedSentIds) =>
          update(worktree, (s) => {
            const outdated = new Set(outdatedSentIds);
            let changed = false;
            const comments = s.comments.map((c) => {
              if (c.path !== path || c.start === 0 || commentStatus(c) !== "sent") return c;
              if (outdated.has(c.id)) {
                if (c.addressed === "lines") return c;
                changed = true;
                return { ...c, addressed: "lines" as const };
              }
              if (c.addressed === "lines") {
                changed = true;
                return { ...c, addressed: undefined };
              }
              return c;
            });
            return changed ? { comments } : null;
          }),
        setStatus: (worktree, id, status) =>
          update(worktree, (s) => {
            const c = s.comments.find((x) => x.id === id);
            if (!c || commentStatus(c) === status) return null;
            const nextRound =
              status === "sent"
                ? (c.round ?? s.comments.reduce((m, x) => Math.max(m, x.round ?? 0), 0) + 1)
                : status === "pending"
                  ? undefined
                  : c.round;
            const sentAt = status === "sent" ? (c.sentAt ?? Date.now()) : status === "pending" ? undefined : c.sentAt;
            const addressed = status === "pending" ? undefined : status === "sent" ? undefined : c.addressed;
            return {
              comments: s.comments.map((x) =>
                x.id === id ? { ...x, status, sentAt, round: nextRound, addressed } : x,
              ),
            };
          }),
        setStatusMany: (worktree, ids, status) =>
          update(worktree, (s) => {
            if (ids.length === 0) return null;
            const target = new Set(ids);
            const now = Date.now();
            const nextRound = s.comments.reduce((m, x) => Math.max(m, x.round ?? 0), 0) + 1;
            let changed = false;
            const comments = s.comments.map((c) => {
              if (!target.has(c.id) || commentStatus(c) === status) return c;
              changed = true;
              const sentAt = status === "sent" ? (c.sentAt ?? now) : status === "pending" ? undefined : c.sentAt;
              const round = status === "sent" ? (c.round ?? nextRound) : status === "pending" ? undefined : c.round;
              const addressed = status === "pending" || status === "sent" ? undefined : c.addressed;
              return { ...c, status, sentAt, round, addressed };
            });
            return changed ? { comments } : null;
          }),
        restoreStatuses: (worktree, snapshots) =>
          update(worktree, (s) => {
            if (snapshots.length === 0) return null;
            const map = new Map(snapshots.map((x) => [x.id, x]));
            let changed = false;
            const comments = s.comments.map((c) => {
              const snap = map.get(c.id);
              if (!snap) return c;
              changed = true;
              return { ...c, status: snap.status, sentAt: snap.sentAt, round: snap.round, addressed: snap.addressed };
            });
            return changed ? { comments } : null;
          }),
        remove: (worktree, id) =>
          update(worktree, (s) =>
            s.comments.some((x) => x.id === id) ? { comments: s.comments.filter((x) => x.id !== id) } : null,
          ),
        removeMany: (worktree, ids) =>
          update(worktree, (s) => {
            const drop = new Set(ids);
            const comments = s.comments.filter((x) => !drop.has(x.id));
            return comments.length === s.comments.length ? null : { comments };
          }),
        clear: (worktree) => update(worktree, (s) => (s.comments.length > 0 ? { comments: [] } : null)),
        clearStatus: (worktree, status) =>
          update(worktree, (s) => {
            const comments = s.comments.filter((c) => commentStatus(c) !== status);
            return comments.length === s.comments.length ? null : { comments };
          }),
        restore: (worktree, comments) =>
          update(worktree, (s) => {
            const have = new Set(s.comments.map((c) => c.id));
            const back = comments.filter((c) => !have.has(c.id));
            return back.length > 0 ? { comments: [...s.comments, ...back] } : null;
          }),
      };
    },
    { name: "changes-comments", version: 1, storage: shared.storage },
  ),
);

shared.listen(useCommentsStore);

const NONE: ReviewComment[] = [];

/** A worktree's review comments, in the order they were written. */
export function useComments(worktree: string | null): ReviewComment[] {
  return useCommentsStore((s) => (worktree && s.byWorktree[worktree]?.comments) || NONE);
}

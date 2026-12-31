import { create } from "zustand";

import type { ReviewComment } from "./comments-store";

/** The comment being written: where it goes, the lines it is about, and unsaved draft text. */
export type CommentDraft = Pick<ReviewComment, "path" | "side" | "start" | "end" | "code"> & {
  worktree: string;
  text?: string;
};

type CommentDraftStore = {
  draft: CommentDraft | null;
  open: (draft: CommentDraft) => void;
  setText: (text: string) => void;
  close: () => void;
};

/** One new comment at a time, open under its lines until saved or cancelled. Preserves text across file switches. */
export const useCommentDraft = create<CommentDraftStore>()((set, get) => ({
  draft: null,
  open: (draft) => set({ draft }),
  setText: (text) => {
    const cur = get().draft;
    if (cur && cur.text !== text) set({ draft: { ...cur, text } });
  },
  close: () => set({ draft: null }),
}));

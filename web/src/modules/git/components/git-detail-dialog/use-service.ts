import { useEffect, useRef } from "react";

import { useWorktree } from "@/modules/workbench/worktree";

import { useDetailReturnStore } from "../../detail-return-store";
import { useCloseDetail, useDetailParams, useOpenCommit, useOpenCommitTree } from "../../navigation";

export function useService() {
  const { worktree } = useWorktree();
  const { commit, commitTree, detailPath, revision, compare, compareTo, compareMode, committedOnly } =
    useDetailParams();
  const close = useCloseDetail();
  const openCommit = useOpenCommit();
  const openCommitTree = useOpenCommitTree();
  const open = !!worktree && (!!commit || (!!revision && !!detailPath) || (!!compare && !!detailPath));
  const onOpenChange = (o: boolean) => {
    if (o) return;
    if (worktree && revision && detailPath) {
      const ret = useDetailReturnStore.getState().consumeReturnTo(worktree);
      if (ret) {
        if (ret.commitTree) openCommitTree(ret.sha);
        else openCommit(ret.sha);
        return;
      }
    }
    useDetailReturnStore.getState().setReturnTo(null);
    close();
  };

  // Remember the background element (e.g. GraphView scroller) focused before the dialog opened so Esc restores focus
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const el = document.activeElement;
      previousFocusRef.current = el instanceof HTMLElement ? el : null;
    }
    wasOpenRef.current = open;
  }, [open]);

  const restoreFocus = () => {
    const el = previousFocusRef.current;
    previousFocusRef.current = null;
    if (el?.isConnected) {
      window.setTimeout(() => el.focus({ preventScroll: true }), 0);
    }
  };

  return {
    worktree,
    commit,
    commitTree,
    detailPath,
    revision,
    compare,
    compareTo,
    compareMode,
    committedOnly,
    open,
    onOpenChange,
    restoreFocus,
  };
}

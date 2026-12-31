"use client";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

import { CommitFileDiff } from "../commit-file-diff";
import { CommitView } from "../commit-view";
import { CompareFileDiff } from "../compare-file-diff";
import { RevisionView } from "../revision-view";
import { useService } from "./use-service";

/**
 * Git details over whatever view is open: a commit, a file of a commit, a
 * file at a revision, a compared file. They are in the URL, so browser back
 * closes the dialog and the list underneath keeps its place.
 */
export function GitDetailDialog() {
  const {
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
  } = useService();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        tabIndex={-1}
        className="flex h-[88vh] w-[min(1440px,94vw)] max-w-none flex-col gap-0 overflow-hidden p-0 outline-none focus:outline-none sm:max-w-none"
        aria-describedby={undefined}
        // move focus onto the dialog container itself (not the first button, so no tooltip pops,
        // and not leaving focus behind on the background view)
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          restoreFocus();
        }}
        onPointerDownOutside={(e) => {
          if (e.target instanceof Element && e.target.closest("[data-definition-picker]")) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (e.target instanceof Element && e.target.closest("[data-definition-picker]")) e.preventDefault();
        }}
      >
        <DialogTitle className="sr-only">{commit ? "提交详情" : revision ? "历史版本" : "对比文件"}</DialogTitle>
        {!worktree ? null : commit && detailPath ? (
          <CommitFileDiff key={worktree} worktree={worktree} sha={commit} path={detailPath} />
        ) : commit ? (
          <CommitView
            key={`${worktree}:${commit}:${commitTree ? "tree" : "diff"}`}
            worktree={worktree}
            sha={commit}
            focusPath={detailPath}
            initialTree={commitTree}
          />
        ) : revision && detailPath ? (
          <RevisionView
            key={`${worktree}:revision:${revision}:${detailPath}`}
            worktree={worktree}
            revision={revision}
            path={detailPath}
          />
        ) : compare && detailPath ? (
          <CompareFileDiff
            key={`${worktree}:compare:${compare}:${compareTo ?? ""}:${compareMode}:${committedOnly}:${detailPath}`}
            worktree={worktree}
            base={compare}
            target={compareTo}
            mode={compareMode}
            committedOnly={committedOnly}
            path={detailPath}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

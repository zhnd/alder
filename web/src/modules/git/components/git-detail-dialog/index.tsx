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
  const { worktree, commit, detailPath, revision, compare, compareTo, committedOnly, open, onOpenChange } =
    useService();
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
      >
        <DialogTitle className="sr-only">{commit ? "提交详情" : revision ? "历史版本" : "对比文件"}</DialogTitle>
        {!worktree ? null : commit && detailPath ? (
          <CommitFileDiff
            key={`${worktree}:${commit}:${detailPath}`}
            worktree={worktree}
            sha={commit}
            path={detailPath}
          />
        ) : commit ? (
          <CommitView key={`${worktree}:${commit}`} worktree={worktree} sha={commit} focusPath={detailPath} />
        ) : revision && detailPath ? (
          <RevisionView
            key={`${worktree}:revision:${revision}:${detailPath}`}
            worktree={worktree}
            revision={revision}
            path={detailPath}
          />
        ) : compare && detailPath ? (
          <CompareFileDiff
            key={`${worktree}:compare:${compare}:${compareTo ?? ""}:${committedOnly}:${detailPath}`}
            worktree={worktree}
            base={compare}
            target={compareTo}
            committedOnly={committedOnly}
            path={detailPath}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

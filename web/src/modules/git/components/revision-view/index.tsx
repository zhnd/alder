"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  FileCode2,
  GitCommitHorizontal,
  GitCompareArrows,
  History,
  X,
} from "lucide-react";

import { TimeLabel } from "@/components/time-label";
import { CodeViewer } from "@/modules/files/components/code-viewer";

import { StripButton } from "../strip-button";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Read-only snapshot of a file at a revision (WebStorm "Show Revision",
 * GitLens "Open File at Revision"), with previous / next revision of that file.
 */
export function RevisionView(props: Props) {
  const { worktree, revision, path } = props;
  const {
    onOpenRevision,
    onOpenCommit,
    onOpenCommitFile,
    onOpenCurrent,
    onClose,
    canReturnToTree,
    onBackToTree,
    detail,
    changedInCommit,
    more,
    entries,
    at,
    older,
    newer,
    source,
  } = useService(props);

  const banner = (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-muted/60 px-3 text-[13px]">
      {canReturnToTree && (
        <button
          type="button"
          onClick={onBackToTree}
          className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-chrome-hover hover:text-foreground"
          title="返回提交文件树 (Esc)"
        >
          <ArrowLeft className="size-3.5" />
          <span>返回文件树</span>
        </button>
      )}
      <History className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 text-muted-foreground">版本</span>
      <span className="shrink-0 font-mono">{revision.slice(0, 7)}</span>
      {detail.data && (
        <>
          <span className="min-w-0 truncate" title={detail.data.subject}>
            {detail.data.subject}
          </span>
          <span className="shrink-0 text-muted-foreground">{detail.data.author}</span>
          <TimeLabel sec={detail.data.time} className="shrink-0 text-muted-foreground" />
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {entries.length > 1 && at >= 0 && (
          <>
            <StripButton
              label="更新的版本 (⌥↑)"
              onClick={() => newer && onOpenRevision(newer.sha, newer.path)}
              disabled={!newer}
            >
              <ArrowUp className="size-3.5" />
            </StripButton>
            <span className="min-w-20 text-center text-[11.5px] text-muted-foreground tabular-nums">
              {at + 1} / {entries.length}
              {more ? "+" : ""}
            </span>
            <StripButton
              label="更早的版本 (⌥↓)"
              onClick={() => older && onOpenRevision(older.sha, older.path)}
              disabled={!older}
            >
              <ArrowDown className="size-3.5" />
            </StripButton>
          </>
        )}
        {changedInCommit ? (
          <StripButton label="查看这次提交对此文件的改动" onClick={() => onOpenCommitFile(revision, path)}>
            <GitCompareArrows className="size-3.5" />
          </StripButton>
        ) : (
          <StripButton label="查看此次提交" onClick={() => onOpenCommit(revision)}>
            <GitCommitHorizontal className="size-3.5" />
          </StripButton>
        )}
        <StripButton label="打开当前工作区版本" onClick={onOpenCurrent}>
          <FileCode2 className="size-3.5" />
        </StripButton>
        <StripButton label="关闭" onClick={onClose}>
          <X className="size-3.5" />
        </StripButton>
      </div>
    </div>
  );

  return (
    <CodeViewer worktree={worktree} path={path} revision={revision} lines={null} source={source} banner={banner} />
  );
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Link2 } from "lucide-react";

import { api, type DirEntry, keys } from "@/api";
import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { cn } from "@/lib/utils";

import { FILE_STATUS } from "../../constants";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Lazy historical repository tree at a commit (`git_tree_entries` via gix):
 * loads one directory level at a time so even million-file monorepos open
 * instantly. Clicking a file opens it read-only at that revision.
 */
export function CommitTree(props: Props) {
  const { worktree, sha, onOpenFile } = props;
  const { root, expanded, toggleDir, changedStatus } = useService(props);

  if (root.error) return <PaneMessage tone="error">{root.error.message}</PaneMessage>;
  if (!root.data) return <PaneSkeleton rows={8} className="px-3 py-2" />;
  if (root.data.length === 0) return <PaneMessage>该提交的目录树为空</PaneMessage>;

  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5" aria-label="该提交的完整文件树">
      {root.data.map((entry) => (
        <TreeNode
          key={entry.path}
          worktree={worktree}
          sha={sha}
          entry={entry}
          depth={0}
          expanded={expanded}
          toggleDir={toggleDir}
          changedStatus={changedStatus}
          onOpenFile={onOpenFile}
        />
      ))}
    </ul>
  );
}

function TreeNode({
  worktree,
  sha,
  entry,
  depth,
  expanded,
  toggleDir,
  changedStatus,
  onOpenFile,
}: {
  worktree: string;
  sha: string;
  entry: DirEntry;
  depth: number;
  expanded: Set<string>;
  toggleDir: (dir: string) => void;
  changedStatus: Map<string, string>;
  onOpenFile: (path: string) => void;
}) {
  const isDir = entry.kind === "dir";
  const isOpen = isDir && expanded.has(entry.path);
  const status = changedStatus.get(entry.path);

  const children = useQuery({
    queryKey: keys.treeEntries(worktree, sha, entry.path),
    queryFn: () => api.treeEntries(worktree, sha, entry.path),
    enabled: isOpen,
    staleTime: Infinity,
  });

  return (
    <li>
      <button
        type="button"
        aria-expanded={isDir ? isOpen : undefined}
        onClick={() => (isDir ? toggleDir(entry.path) : onOpenFile(entry.path))}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        title={isDir ? entry.path : `查看 ${entry.path} 在 ${sha.slice(0, 7)} 时的内容`}
        className="flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-foreground/90 hover:bg-chrome-hover"
      >
        {isDir ? (
          <>
            {isOpen ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            {isOpen ? (
              <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
            )}
          </>
        ) : (
          <>
            <span className="w-3.5 shrink-0" />
            {entry.kind === "symlink" ? (
              <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            )}
          </>
        )}
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {status && (
          <span className={cn("shrink-0 font-mono text-[11px] font-semibold", FILE_STATUS[status]?.[1])}>{status}</span>
        )}
      </button>
      {isOpen && (
        <ul>
          {children.error ? (
            <li style={{ paddingLeft: `${26 + depth * 14}px` }} className="py-1 text-[11.5px] text-destructive">
              {children.error.message}
            </li>
          ) : !children.data ? (
            <li style={{ paddingLeft: `${26 + depth * 14}px` }} className="py-1 text-[11.5px] text-muted-foreground">
              加载中…
            </li>
          ) : (
            children.data.map((child) => (
              <TreeNode
                key={child.path}
                worktree={worktree}
                sha={sha}
                entry={child}
                depth={depth + 1}
                expanded={expanded}
                toggleDir={toggleDir}
                changedStatus={changedStatus}
                onOpenFile={onOpenFile}
              />
            ))
          )}
        </ul>
      )}
    </li>
  );
}

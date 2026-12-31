"use client";

import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Link2 } from "lucide-react";
import { memo } from "react";

import { PaneMessage, PaneSkeleton } from "@/components/pane";
import { cn } from "@/lib/utils";

import { FILE_STATUS } from "../../constants";
import type { FlatTreeRow } from "./libs";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * Virtualized lazy historical repository tree at a commit (`git_tree_entries`
 * via gix): loads one directory level on expand so even million-file monorepos
 * stay fast. Clicking a file opens it read-only at that revision and remembers
 * tree selection + scroll offset for returning back.
 */
export function CommitTree(props: Props) {
  const { sha } = props;
  const { root, rows, selectedPath, toggleDir, openFile, scroller, totalSize, visible } = useService(props);

  if (root.error) return <PaneMessage tone="error">{root.error.message}</PaneMessage>;
  if (!root.data) return <PaneSkeleton rows={8} className="px-3 py-2" />;
  if (root.data.length === 0) return <PaneMessage>该提交的目录树为空</PaneMessage>;

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
      <ul className="relative" style={{ height: totalSize }} aria-label="该提交的完整文件树">
        {visible.map((v) => {
          const row = rows[v.index];
          return (
            <CommitTreeRow
              key={row.key}
              row={row}
              top={v.start}
              sha={sha}
              selected={row.kind === "entry" && row.entry.kind !== "dir" && row.entry.path === selectedPath}
              onToggleDir={toggleDir}
              onOpenFile={openFile}
            />
          );
        })}
      </ul>
    </div>
  );
}

const CommitTreeRow = memo(function CommitTreeRow({
  row,
  top,
  sha,
  selected,
  onToggleDir,
  onOpenFile,
}: {
  row: FlatTreeRow;
  top: number;
  sha: string;
  selected: boolean;
  onToggleDir: (dir: string) => void;
  onOpenFile: (path: string) => void;
}) {
  if (row.kind === "loading") {
    return (
      <li
        style={{ top, paddingLeft: `${26 + row.depth * 14}px` }}
        className="absolute inset-x-0 flex h-7 items-center text-[11.5px] text-muted-foreground"
      >
        加载中…
      </li>
    );
  }
  if (row.kind === "error") {
    return (
      <li
        style={{ top, paddingLeft: `${26 + row.depth * 14}px` }}
        className="absolute inset-x-0 flex h-7 items-center truncate text-[11.5px] text-destructive"
      >
        {row.message}
      </li>
    );
  }
  const { entry, depth, open, status } = row;
  const isDir = entry.kind === "dir";
  return (
    <li style={{ top }} className="absolute inset-x-0 h-7">
      <button
        type="button"
        aria-expanded={isDir ? open : undefined}
        aria-current={selected ? "page" : undefined}
        onClick={() => (isDir ? onToggleDir(entry.path) : onOpenFile(entry.path))}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        title={isDir ? entry.path : `查看 ${entry.path} 在 ${sha.slice(0, 7)} 时的内容`}
        className={cn(
          "flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-foreground/90 hover:bg-chrome-hover",
          selected && "bg-signal-soft font-medium text-foreground hover:bg-signal-soft",
        )}
      >
        {isDir ? (
          <>
            {open ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            {open ? (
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
    </li>
  );
});

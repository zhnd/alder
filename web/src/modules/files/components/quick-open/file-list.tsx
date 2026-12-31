import { ChevronRight, Clock, FileCode2, FileDiff, Folder, FolderOpen, FolderTree } from "lucide-react";

import type { Change, ChangeKind, FuzzyFolderHit, FuzzyPathHit } from "@/api";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { cn } from "@/lib/utils";

import { HighlightedPath } from "../highlighted-path";
import { cmdkVal, type FileResultsView } from "./libs";

const GIT_BADGE: Record<ChangeKind, [string, string]> = {
  added: ["A", "text-git-add"],
  untracked: ["U", "text-git-add"],
  modified: ["M", "text-git-mod"],
  type_changed: ["T", "text-git-mod"],
  renamed: ["R", "text-git-mod"],
  copied: ["C", "text-git-mod"],
  deleted: ["D", "text-git-del"],
  conflicted: ["!", "text-git-del"],
};

export function FileTrailingMeta({
  path,
  line,
  changeMap,
  openTabSet,
}: {
  path: string;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
}) {
  const kind = changeMap.get(path);
  const badge = kind ? GIT_BADGE[kind] : null;
  const isOpen = openTabSet.has(path);
  if (!badge && !isOpen && line === null) return null;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {line !== null && (
        <span className="rounded bg-signal-soft px-1 font-mono text-[10.5px] text-signal tabular-nums">:{line}</span>
      )}
      {isOpen && (
        <span className="rounded bg-chrome-active px-1.5 py-0.5 text-[10.5px] text-muted-foreground">已打开</span>
      )}
      {badge && <span className={cn("w-3 text-center font-mono text-[11px] font-semibold", badge[1])}>{badge[0]}</span>}
    </span>
  );
}

function FolderBlock({
  folder,
  line,
  changeMap,
  openTabSet,
  onEnterFolder,
  onOpenFile,
  onReveal,
}: {
  folder: FuzzyFolderHit;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
  onEnterFolder: (dirPath: string) => void;
  onOpenFile: (path: string, line: number | null) => void;
  onReveal: (targetPath: string) => void;
}) {
  const expanded = folder.children.length > 0;
  const folderName = folder.path.split("/").pop() || folder.path;

  return (
    <div className="space-y-0.5">
      <CommandItem
        value={cmdkVal("folder", folder.path)}
        onSelect={() => onEnterFolder(folder.path)}
        className="group/folder gap-2.5"
      >
        {expanded ? (
          <FolderOpen className="size-3.5 shrink-0 text-signal" />
        ) : (
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <HighlightedPath path={folder.path} positions={folder.positions} isDir />
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {folder.file_count === 0 ? "空目录" : `${folder.file_count.toLocaleString()} 个文件`}
          </span>
          <button
            type="button"
            tabIndex={-1}
            title="在文件树中定位"
            aria-label={`在文件树中定位 ${folder.path}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onReveal(folder.path);
            }}
            className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/folder:opacity-100 group-data-selected/command-item:opacity-100 hover:bg-chrome-active hover:text-foreground"
          >
            <FolderTree className="size-3" />
          </button>
        </span>
      </CommandItem>

      {expanded && (
        <div className="ml-3.5 space-y-0.5 border-l border-border/70 pl-2">
          {folder.children.map((child) =>
            child.is_dir ? (
              <CommandItem
                key={`child-dir:${child.path}`}
                value={cmdkVal("child-dir", child.path)}
                onSelect={() => onEnterFolder(child.path)}
                className="gap-2 py-1 text-[13px]"
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={child.path} positions={[]} isDir hideParent />
                <span className="ml-auto text-[11px] text-muted-foreground/75">子目录</span>
              </CommandItem>
            ) : (
              <CommandItem
                key={`child-file:${child.path}`}
                value={cmdkVal("child-file", child.path)}
                onSelect={() => onOpenFile(child.path, line)}
                className="gap-2 py-1 text-[13px]"
              >
                <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={child.path} positions={[]} hideParent />
                <FileTrailingMeta path={child.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
              </CommandItem>
            ),
          )}
          {folder.direct_count > folder.children.length && (
            <CommandItem
              value={cmdkVal("more", folder.path)}
              onSelect={() => onEnterFolder(folder.path)}
              className="gap-2 py-1 text-[12px] text-muted-foreground"
            >
              <ChevronRight className="size-3 shrink-0" />
              <span>
                查看 <span className="font-mono text-foreground/85">{folderName}/</span> 下全部{" "}
                {folder.direct_count.toLocaleString()} 项…
              </span>
              <span className="ml-auto text-[11px] text-muted-foreground/75">Tab</span>
            </CommandItem>
          )}
        </div>
      )}
    </div>
  );
}

function FileHitRow({
  hit,
  line,
  changeMap,
  openTabSet,
  onOpen,
}: {
  hit: FuzzyPathHit;
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
  onOpen: (path: string, line: number | null) => void;
}) {
  return (
    <CommandItem value={cmdkVal("file", hit.path)} onSelect={() => onOpen(hit.path, line)} className="gap-2.5">
      <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
      <HighlightedPath path={hit.path} positions={hit.positions} />
      <FileTrailingMeta path={hit.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
    </CommandItem>
  );
}

export function QuickOpenFileList({
  totalFiles,
  fileQuery,
  fileView,
  recent,
  recentChanged,
  line,
  changeMap,
  openTabSet,
  onOpen,
  onReveal,
  enterFolder,
}: {
  totalFiles: number | null;
  fileQuery: string;
  fileView: FileResultsView;
  recent: string[];
  recentChanged: Change[];
  line: number | null;
  changeMap: ReadonlyMap<string, ChangeKind>;
  openTabSet: ReadonlySet<string>;
  onOpen: (path: string, line: number | null) => void;
  onReveal: (targetPath: string) => void;
  enterFolder: (dirPath: string) => void;
}) {
  if (totalFiles === null && (fileQuery || (recent.length === 0 && recentChanged.length === 0))) {
    return <div className="py-6 text-center text-sm text-muted-foreground">正在读取文件列表…</div>;
  }

  if (!fileQuery) {
    if (recent.length === 0 && recentChanged.length === 0) {
      return (
        <div className="space-y-1 px-4 py-6 text-center text-sm text-muted-foreground">
          <p>
            输入文件名或文件夹名，例如 <span className="font-mono text-foreground">find-bar</span> 或{" "}
            <span className="font-mono text-foreground">files/index</span>
          </p>
          <p className="text-[12px]">
            输入 <span className="font-mono text-foreground">/</span> 可直接从根目录浏览文件夹
          </p>
        </div>
      );
    }
    return (
      <>
        {recent.length > 0 && (
          <CommandGroup heading="最近打开">
            {recent.map((p) => (
              <CommandItem key={p} value={cmdkVal("recent", p)} onSelect={() => onOpen(p, line)} className="gap-2.5">
                <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={p} positions={[]} />
                <FileTrailingMeta path={p} line={line} changeMap={changeMap} openTabSet={openTabSet} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {recentChanged.length > 0 && (
          <CommandGroup heading="当前改动">
            {recentChanged.map((c) => (
              <CommandItem
                key={c.path}
                value={cmdkVal("changed", c.path)}
                onSelect={() => onOpen(c.path, line)}
                className="gap-2.5"
              >
                <FileDiff className="size-3.5 shrink-0 text-git-mod" />
                <HighlightedPath path={c.path} positions={[]} />
                <FileTrailingMeta path={c.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </>
    );
  }

  if (fileView.folderBrowse) {
    if (!fileView.primaryFolder) {
      return <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的文件夹</div>;
    }
    return (
      <>
        <CommandGroup
          heading={
            fileView.primaryFolder.path
              ? `${fileView.primaryFolder.path}/（${fileView.primaryFolder.direct_count.toLocaleString()} 项）`
              : `根目录（${fileView.primaryFolder.direct_count.toLocaleString()} 项）`
          }
        >
          {fileView.primaryFolder.children.length === 0 ? (
            <div className="py-5 text-center text-[13px] text-muted-foreground">此文件夹为空</div>
          ) : (
            fileView.primaryFolder.children.map((child) =>
              child.is_dir ? (
                <CommandItem
                  key={`folder:${child.path}`}
                  value={cmdkVal("folder", child.path)}
                  onSelect={() => enterFolder(child.path)}
                  className="gap-2.5"
                >
                  <Folder className="size-3.5 shrink-0 text-signal" />
                  <HighlightedPath path={child.path} positions={[]} isDir hideParent />
                  <span className="ml-auto text-[11px] text-muted-foreground/75">Tab 进入</span>
                </CommandItem>
              ) : (
                <CommandItem
                  key={`file:${child.path}`}
                  value={cmdkVal("file", child.path)}
                  onSelect={() => onOpen(child.path, line)}
                  className="gap-2.5"
                >
                  <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                  <HighlightedPath path={child.path} positions={[]} hideParent />
                  <FileTrailingMeta path={child.path} line={line} changeMap={changeMap} openTabSet={openTabSet} />
                </CommandItem>
              ),
            )
          )}
        </CommandGroup>
        {fileView.otherFolders.length > 0 && (
          <CommandGroup heading={`其他匹配目录（${fileView.otherFolders.length}）`}>
            {fileView.otherFolders.map((f) => (
              <CommandItem
                key={`folder:${f.path}`}
                value={cmdkVal("folder", f.path)}
                onSelect={() => enterFolder(f.path)}
                className="gap-2.5"
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <HighlightedPath path={f.path} positions={f.positions} isDir />
                <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                  {f.file_count.toLocaleString()} 个文件
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </>
    );
  }

  const folderCount = fileView.folders.length;
  const fileCount = fileView.files.length;
  if (folderCount === 0 && fileCount === 0) {
    return <div className="py-6 text-center text-sm text-muted-foreground">没有匹配的文件或文件夹</div>;
  }

  const folderGroup = folderCount > 0 && (
    <CommandGroup heading={`匹配的文件夹（${folderCount}）`}>
      {fileView.folders.map((folder) => (
        <FolderBlock
          key={folder.path}
          folder={folder}
          line={line}
          changeMap={changeMap}
          openTabSet={openTabSet}
          onEnterFolder={enterFolder}
          onOpenFile={onOpen}
          onReveal={onReveal}
        />
      ))}
    </CommandGroup>
  );

  const fileGroup = fileCount > 0 && (
    <CommandGroup
      heading={
        folderCount > 0
          ? `其他匹配文件（${fileCount >= 80 ? "前 80" : fileCount}）`
          : `${fileCount >= 80 ? "前 80 个" : `${fileCount} 个`}匹配文件`
      }
    >
      {fileView.files.map((hit) => (
        <FileHitRow
          key={hit.path}
          hit={hit}
          line={line}
          changeMap={changeMap}
          openTabSet={openTabSet}
          onOpen={onOpen}
        />
      ))}
    </CommandGroup>
  );

  return fileView.foldersFirst ? (
    <>
      {folderGroup}
      {fileGroup}
    </>
  ) : (
    <>
      {fileGroup}
      {folderGroup}
    </>
  );
}

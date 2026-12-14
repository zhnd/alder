"use client";

import type { Change } from "@/api";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";

import { GROUP_TITLE } from "../../constants";
import { kindIn, treeOrder } from "../../libs";
import type { ChangeDir, ChangeGroup, ChangeRowItem } from "../../types";

type MenuDeps = {
  worktree: string;
  rowByKey: Map<string, ChangeRowItem>;
  groupListByKey: Map<ChangeGroup, Change[]>;
  reviewed: Set<string>;
  editor: { label: string; open: (absPath: string) => void } | null;
  onOpen: (c: Change, group: ChangeGroup) => void;
  openFile: (path: string) => void;
  showFileHistory: (path: string) => void;
  openFileComment: (path: string) => void;
  copyText: (text: string, label: string) => void;
  revealFinder: (path: string) => void;
  revealTree: (path: string) => void;
  onToggleReviewed: (c: Change) => void;
  onToggleDirReviewed: (dir: ChangeDir, reviewed: boolean) => void;
  onMarkGroupReviewed: (group: ChangeGroup, reviewed: boolean) => void;
};

/** Build context menu items for a file, directory, or group row in ChangesPane. */
export function renderChangeMenuItems(key: string, deps: MenuDeps) {
  const row = deps.rowByKey.get(key);
  if (!row) return null;
  if (row.kind === "file") {
    const c = row.change;
    const kind = kindIn(c, row.group);
    const isReviewed = deps.reviewed.has(c.path);
    const abs = `${deps.worktree}/${c.path}`;
    return (
      <>
        {kind !== "deleted" && <ContextMenuItem onSelect={() => deps.openFile(c.path)}>打开源文件</ContextMenuItem>}
        <ContextMenuItem onSelect={() => deps.onToggleReviewed(c)}>
          {isReviewed ? "取消已审阅标记" : "标记为已审阅"}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            deps.onOpen(c, row.group);
            deps.openFileComment(c.path);
          }}
        >
          添加文件整体意见
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => deps.copyText(c.path, "已复制相对路径")}>复制相对路径</ContextMenuItem>
        <ContextMenuItem onSelect={() => deps.copyText(abs, "已复制路径")}>复制路径</ContextMenuItem>
        <ContextMenuSeparator />
        {kind !== "deleted" && (
          <ContextMenuItem onSelect={() => deps.revealTree(c.path)}>在文件树中定位</ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => deps.showFileHistory(c.path)}>查看文件历史</ContextMenuItem>
        {kind !== "deleted" && (
          <ContextMenuItem onSelect={() => deps.revealFinder(c.path)}>在 Finder 中显示</ContextMenuItem>
        )}
        {kind !== "deleted" && deps.editor && (
          <ContextMenuItem onSelect={() => deps.editor!.open(abs)}>{deps.editor.label}</ContextMenuItem>
        )}
      </>
    );
  }
  if (row.kind === "dir") {
    const dirFiles = treeOrder(row.dir);
    const allDone = dirFiles.length > 0 && dirFiles.every((f) => deps.reviewed.has(f.path));
    return (
      <>
        {!allDone && (
          <ContextMenuItem onSelect={() => deps.onToggleDirReviewed(row.dir, true)}>
            将此目录下 {dirFiles.length} 个文件全部标为已阅
          </ContextMenuItem>
        )}
        {dirFiles.some((f) => deps.reviewed.has(f.path)) && (
          <ContextMenuItem onSelect={() => deps.onToggleDirReviewed(row.dir, false)}>
            取消此目录下文件的已阅标记
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => deps.copyText(row.dir.path, "已复制目录相对路径")}>
          复制目录相对路径
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => deps.revealFinder(row.dir.path)}>在 Finder 中显示</ContextMenuItem>
      </>
    );
  }
  const list = deps.groupListByKey.get(row.group) ?? [];
  const allDone = list.length > 0 && list.every((f) => deps.reviewed.has(f.path));
  return (
    <>
      {!allDone && (
        <ContextMenuItem onSelect={() => deps.onMarkGroupReviewed(row.group, true)}>
          将「{GROUP_TITLE[row.group]}」全部标为已阅（{list.length}）
        </ContextMenuItem>
      )}
      {list.some((f) => deps.reviewed.has(f.path)) && (
        <ContextMenuItem onSelect={() => deps.onMarkGroupReviewed(row.group, false)}>
          取消「{GROUP_TITLE[row.group]}」已阅标记
        </ContextMenuItem>
      )}
    </>
  );
}

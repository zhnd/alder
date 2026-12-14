"use client";

import { MessageSquarePlus, MessageSquareWarning } from "lucide-react";

import { Segmented } from "@/components/segmented";
import { CommentCard } from "@/modules/changes/components/comment-card";
import { CommentThread } from "@/modules/changes/components/comment-thread";
import { FileCommentsBanner } from "@/modules/changes/components/file-comments-banner";

import { CodeViewer } from "../code-viewer";
import { DiffViewer } from "../diff-viewer";
import { EditorTabs } from "../editor-tabs";
import { FilePreview } from "../file-preview";
import { IconAction } from "../icon-action";
import { Welcome } from "../welcome";
import { MODE_LABEL } from "./constants";
import type { Mode } from "./types";
import { useService } from "./use-service";

/** The main area of the files and search views: tabs, then the open file (preview, source or diff) or the welcome page. */
export function Editor() {
  const {
    worktree,
    path,
    lines,
    oldPath,
    changes,
    change,
    changed,
    kind,
    mode,
    modes,
    setMode,
    tabs,
    openFile,
    openDiff,
    closeTab,
    closeOthers,
    closeRight,
    closeUnchanged,
    closeAll,
    selectLines,
    dirty,
    diffComments,
    outdated,
    onAddFileComment,
  } = useService();

  // a file that previews, or a changed one, switches between what it can show
  const modeSwitch = modes.length > 1 && (
    <Segmented
      label="查看方式"
      size="sm"
      value={mode}
      options={modes.map((m) => ({ value: m, label: MODE_LABEL[m] }))}
      onChange={(v) => setMode(v as Mode)}
      className="ml-1.5"
    />
  );

  return (
    <>
      <EditorTabs
        worktree={worktree}
        tabs={tabs.tabs}
        active={path}
        changed={changed}
        dirty={dirty}
        onSelect={(p) => openFile(p)}
        onPin={tabs.pin}
        onClose={(p) => void closeTab(p)}
        onCloseOthers={(p) => void closeOthers(p)}
        onCloseRight={(p) => void closeRight(p)}
        onCloseUnchanged={() => void closeUnchanged()}
        onCloseAll={() => void closeAll()}
      />
      {path ? (
        mode === "diff" ? (
          <DiffViewer
            key={`${worktree}:${path}:diff`}
            worktree={worktree}
            path={path}
            oldPath={oldPath}
            editable={change?.kind !== "deleted"}
            modeSwitch={modeSwitch}
            actions={
              <IconAction label="添加文件整体意见" onClick={onAddFileComment}>
                <MessageSquarePlus className="size-3.5" />
              </IconAction>
            }
            banner={
              <>
                <FileCommentsBanner worktree={worktree} path={path} />
                {outdated.length > 0 && (
                  <details
                    className="group shrink-0 border-b border-border/70 px-4 py-1 text-[12.5px] text-muted-foreground"
                    open
                  >
                    <summary className="flex h-6 cursor-pointer list-none items-center gap-2 select-none hover:text-foreground">
                      <MessageSquareWarning className="size-3.5 shrink-0 text-caution" />
                      {outdated.length} 条评论已过时：评论的代码被改掉了，找不到原样
                    </summary>
                    <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pt-1 pb-2">
                      {outdated.map((c) => (
                        <CommentCard key={c.id} worktree={worktree} comment={c} outdated />
                      ))}
                    </div>
                  </details>
                )}
              </>
            }
            comments={{
              ...diffComments,
              render: (annotation, fileDiff) => (
                <CommentThread
                  worktree={worktree}
                  path={path}
                  side={annotation.side}
                  line={annotation.lineNumber}
                  fileDiff={fileDiff}
                />
              ),
            }}
          />
        ) : mode === "preview" && kind ? (
          <FilePreview
            key={`${worktree}:${path}:preview`}
            worktree={worktree}
            path={path}
            kind={kind}
            modeSwitch={modeSwitch}
          />
        ) : (
          <CodeViewer
            key={`${worktree}:${path}`}
            worktree={worktree}
            path={path}
            lines={lines}
            modeSwitch={modeSwitch}
            onSelectLines={selectLines}
          />
        )
      ) : (
        <Welcome
          changes={changes}
          recent={tabs.recent}
          onOpen={(p) => openFile(p)}
          onOpenChange={(c) => openDiff(c.path, c.old_path)}
        />
      )}
    </>
  );
}

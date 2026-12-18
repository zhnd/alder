"use client";

import type { CodeViewAnnotationArgs, CodeViewFileItem } from "@pierre/diffs/react";
import { MessageSquarePlus, MessageSquareWarning } from "lucide-react";

import { ViewportCode } from "@/components/code-surface/viewport-code";
import { codeOptions } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import { CommentCard } from "@/modules/changes/components/comment-card";
import { CommentThread } from "@/modules/changes/components/comment-thread";
import { FileCommentsBanner } from "@/modules/changes/components/file-comments-banner";

import { formatSize, tokenClickOption } from "../../libs";
import { BlameGutter } from "../blame-gutter";
import { EditableCodeView } from "../editable-code-view";
import { IconAction } from "../icon-action";
import { LineBlameOverlay } from "../line-blame-overlay";
import { ViewerHeader } from "../viewer-header";
import { Loading, Unviewable } from "../viewer-states";
import type { Props } from "./types";
import { useService } from "./use-service";

export type { FileSource } from "./types";

const EMPTY_ITEMS: CodeViewFileItem[] = [];
/** Remove CodeView's extra 8px outer margin so `[data-code]`'s 8px padding matches `ViewportCode`'s `py-2` identically. */
const EDIT_VIEW_LAYOUT = { paddingTop: 0, paddingBottom: 0, gap: 0 } as const;

export function CodeViewer(props: Props) {
  const { worktree, path, source, banner, modeSwitch } = props;
  const {
    handle,
    viewportHandle,
    blameRef,
    editActive,
    editorReady,
    startEditAt,
    goToDefinition,
    findReferences,
    onViewportTokenClick,
    editCss,
    gutterDiff,
    annotatedLines,
    onLineEnter,
    onLineLeave,
    wrap,
    blameOn,
    lineBlameOn,
    scroller,
    setViewportScroller,
    setEditScroller,
    overlayHost,
    setOverlayHost,
    q,
    items,
    onLineSelected,
    reason,
    lineCount,
    lines,
    lineHeight,
    themeType,
    onItemEditChange,
    dirty,
    changedOnDisk,
    save,
    overwrite,
    discard,
    canComment,
    fileContent,
    renderedContent,
    loading,
    showLoadingOverlay,
    outdatedComments,
    onGutterUtilityClick,
    onAddFileComment,
  } = useService(props);

  return (
    <>
      {banner}
      <ViewerHeader
        worktree={worktree}
        path={path}
        line={lines?.start}
        lines={source ? null : lines}
        hideBlame={!!source}
        wrapDisabledReason={blameOn ? "开启逐行追溯时暂不支持自动换行" : undefined}
        modeSwitch={modeSwitch}
      >
        {changedOnDisk ? (
          <span className="flex items-center gap-0.5 text-[12.5px]">
            <span className="px-1 text-caution" title="你编辑期间，文件在磁盘上被改过（可能是 agent）">
              磁盘上已变更
            </span>
            <button
              type="button"
              onClick={overwrite}
              className="h-6 rounded-md px-1.5 text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
              title="用你的版本覆盖磁盘上的文件"
            >
              覆盖
            </button>
            <button
              type="button"
              onClick={discard}
              className="h-6 rounded-md px-1.5 text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
              title="丢掉你的修改，显示磁盘上的版本"
            >
              放弃修改
            </button>
          </span>
        ) : (
          dirty && (
            <button
              type="button"
              onClick={save}
              className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-signal hover:bg-chrome-hover"
              title="保存"
            >
              未保存
            </button>
          )
        )}
        {(canComment || (loading && renderedContent?.canComment)) && (
          <IconAction label="添加文件整体意见" onClick={onAddFileComment}>
            <MessageSquarePlus className="size-3.5" />
          </IconAction>
        )}
        {q.data && (
          <span className="mr-1 text-[11.5px] text-muted-foreground tabular-nums">
            {lines
              ? lines.end > lines.start
                ? `第 ${lines.start}–${lines.end} 行（${lines.end - lines.start + 1} 行）`
                : `第 ${lines.start} 行`
              : lineCount !== null
                ? `${lineCount.toLocaleString()} 行　${formatSize(q.data.size)}`
                : formatSize(q.data.size)}
          </span>
        )}
      </ViewerHeader>
      {canComment && <FileCommentsBanner worktree={worktree} path={path} />}
      {canComment && outdatedComments.length > 0 && (
        <details
          className="group shrink-0 border-b border-border/70 px-4 py-1 text-[12.5px] text-muted-foreground"
          open
        >
          <summary className="flex h-6 cursor-pointer list-none items-center gap-2 select-none hover:text-foreground">
            <MessageSquareWarning className="size-3.5 shrink-0 text-caution" />
            {outdatedComments.length} 条评论已过时：评论的代码被改掉了，找不到原样
          </summary>
          <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pt-1 pb-2">
            {outdatedComments.map((c) => (
              <CommentCard key={c.id} worktree={worktree} comment={c} outdated />
            ))}
          </div>
        </details>
      )}
      {(() => {
        const overlay = q.error ? (
          <Unviewable title="读取失败" detail={q.error.message} />
        ) : showLoadingOverlay ? (
          <Loading />
        ) : !loading && q.data === null ? (
          <Unviewable title="这个版本里还没有这个文件" />
        ) : !loading && reason ? (
          <Unviewable title={reason} detail="Alder 只显示文本文件" />
        ) : null;
        const showCodeView = !loading && overlay === null;
        const activeCode =
          showCodeView && fileContent !== null
            ? {
                code: fileContent,
                path,
                canComment,
                gutterDiff,
                annotatedLines,
                selectedLines: lines,
              }
            : loading
              ? renderedContent
              : null;
        return (
          <div ref={setOverlayHost} className="relative flex min-h-0 flex-1 overflow-hidden">
            {showCodeView && blameOn && <BlameGutter worktree={worktree} path={path} scroller={scroller} />}
            {(showCodeView || (loading && !!activeCode)) && (
              <div className="relative flex min-h-0 min-w-0 flex-1">
                {(!editActive || !editorReady) && activeCode && (
                  <ViewportCode
                    handleRef={viewportHandle}
                    scrollerRef={setViewportScroller}
                    code={activeCode.code}
                    path={activeCode.path}
                    wrap={wrap && !blameOn}
                    lineHeight={lineHeight}
                    gutterDiff={activeCode.gutterDiff}
                    selectedLines={activeCode.selectedLines}
                    onLineSelected={onLineSelected}
                    onLineEnter={onLineEnter}
                    onLineLeave={onLineLeave}
                    onTokenClick={onViewportTokenClick}
                    onCodeClick={source ? undefined : startEditAt}
                    enableGutterUtility={activeCode.canComment}
                    onGutterUtilityClick={onGutterUtilityClick}
                    annotatedLines={activeCode.annotatedLines}
                    renderAnnotation={
                      canComment
                        ? (lineNumber) => (
                            <CommentThread
                              worktree={worktree}
                              path={path}
                              side="additions"
                              line={lineNumber}
                              fileContent={activeCode.code}
                            />
                          )
                        : undefined
                    }
                  />
                )}
                {editActive && (
                  <EditableCodeView
                    handleRef={handle}
                    containerRef={setEditScroller}
                    className={cn(
                      "min-h-0 min-w-0 flex-1 overflow-auto bg-code-bg outline-none focus-visible:outline-none",
                      !editorReady && "pointer-events-none absolute inset-0 opacity-0",
                      !showCodeView && !loading && "hidden",
                    )}
                    items={showCodeView ? items : EMPTY_ITEMS}
                    onItemEditChange={onItemEditChange}
                    renderAnnotation={
                      canComment
                        ? (...[annotation]: CodeViewAnnotationArgs<undefined>) => (
                            <CommentThread
                              worktree={worktree}
                              path={path}
                              side="additions"
                              line={annotation.lineNumber}
                              fileContent={fileContent ?? undefined}
                            />
                          )
                        : undefined
                    }
                    options={{
                      ...codeOptions,
                      unsafeCSS: editCss,
                      themeType,
                      layout: EDIT_VIEW_LAYOUT,
                      // keep the virtualizer's row height and padding in sync with the CSS
                      itemMetrics: { lineHeight, paddingTop: 8, paddingBottom: 8 },
                      // blame rows are positioned by line height: no wrapping while it shows
                      overflow: wrap && !blameOn ? "wrap" : "scroll",
                      disableFileHeader: true,
                      lineHoverHighlight: "both",
                      enableGutterUtility: canComment,
                      onGutterUtilityClick,
                      // VS Code: click a line number to select it, shift-click to extend
                      enableLineSelection: true,
                      onLineSelected,
                      onLineEnter,
                      onLineLeave,
                      onTokenClick: tokenClickOption(path, goToDefinition, findReferences),
                    }}
                  />
                )}
              </div>
            )}
            {showCodeView && lineBlameOn && (
              <LineBlameOverlay
                handleRef={blameRef}
                worktree={worktree}
                path={path}
                scroller={scroller}
                host={overlayHost}
                wrap={wrap}
                editActive={editActive && editorReady}
              />
            )}
            {overlay && (
              <div className={cn("flex min-h-0 flex-1 flex-col", showLoadingOverlay && "absolute inset-0 bg-island")}>
                {overlay}
              </div>
            )}
          </div>
        );
      })()}
    </>
  );
}

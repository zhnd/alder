"use client";

import type { DiffLineAnnotation, FileDiffMetadata } from "@pierre/diffs";
import type { CodeViewAnnotationArgs } from "@pierre/diffs/react";
import { ArrowDown, ArrowUp, Copy, FoldVertical, Info, Pencil, RotateCcw, Undo2 } from "lucide-react";

import { ViewportDiff } from "@/components/code-surface/viewport-diff";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { codeOptions } from "@/lib/highlight";
import type { Preferences } from "@/lib/state/preferences";
import { cn } from "@/lib/utils";

import { tokenClickOption } from "../../libs";
import { EditableCodeView } from "../editable-code-view";
import { FluidDiff } from "../fluid-diff";
import { IconAction } from "../icon-action";
import { ImageDiff } from "../image-diff";
import { ViewerHeader } from "../viewer-header";
import { Loading, NoLineChanges, Unviewable } from "../viewer-states";
import { DIFF_INLINE_MODES, DIFF_LAYOUTS } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

export { DIFF_LAYOUTS } from "./constants";
export type { DiffComments, DiffSource } from "./types";
export { useDiffStyle } from "./use-service";

export function DiffViewer(props: Props) {
  const { path, worktree, banner, leading, actions, modeSwitch, comments, placeholder, primary, hideViewControls } =
    props;
  const {
    diffHandle,
    editorHandle,
    setScroller,
    goToDefinition,
    findReferences,
    canEdit,
    canCopyHunk,
    copyCurrentHunk,
    canRevertHunk,
    reverting,
    revertCurrentHunk,
    undoCount,
    lastUndoLabel,
    undoing,
    undoLastRevert,
    hasExpandedHunks,
    setHasExpandedHunks,
    collapseExpandedHunks,
    isEditing,
    dirty,
    changedOnDisk,
    toggleEdit,
    save,
    overwrite,
    discardEdit,
    onItemEditChange,
    style,
    setStyle,
    wrap,
    ignoreWhitespace,
    toggleIgnoreWhitespace,
    unchanged,
    lineHeight,
    themeType,
    inlineMode,
    setInlineMode,
    inline,
    indicators,
    q,
    editItems,
    selectedLines,
    rawSelection,
    onLineSelected,
    onGutterUtilityClick,
    renderViewportAnnotation,
    onViewportTokenClick,
    reason,
    image,
    fluid,
    fluidTarget,
    fluidLineTarget,
    fileDiff,
    renderedDiff,
    renderedSnapshot,
    loading,
    showLoadingOverlay,
    version,
    stops,
    stats,
    at,
    go,
  } = useService(props);

  const hasDeletionCommentsInFluid = fluid && !!comments?.annotations.some((a) => a.side === "deletions");
  const fluidCommentBanner = hasDeletionCommentsInFluid && (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/70 px-4 text-[12px] text-muted-foreground">
      <Info className="size-3.5 shrink-0 text-signal" />
      <span>旧代码上有评论，流式布局仅显示新代码侧的评论</span>
      <button
        type="button"
        onClick={() => setStyle("split")}
        className="shrink-0 rounded px-1.5 py-0.5 text-signal hover:bg-chrome-hover"
      >
        切到左右对比
      </button>
    </div>
  );

  const diffMoreMenu = !hideViewControls ? (
    <>
      {!image && (
        <>
          <DropdownMenuLabel>差异布局</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={style} onValueChange={(v) => setStyle(v as Preferences["diffStyle"])}>
            {DIFF_LAYOUTS.map((opt) => (
              <DropdownMenuRadioItem key={opt.value} value={opt.value}>
                <opt.icon className="size-3.5 text-muted-foreground" />
                {opt.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuCheckboxItem checked={ignoreWhitespace} onCheckedChange={toggleIgnoreWhitespace}>
        忽略空白（git diff -w）
      </DropdownMenuCheckboxItem>
      {!image && !fluid && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>行内差异</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={inlineMode}
            onValueChange={(v) => setInlineMode(v as Preferences["diffInline"])}
          >
            {DIFF_INLINE_MODES.map((opt) => (
              <DropdownMenuRadioItem key={opt.value} value={opt.value}>
                {opt.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </>
      )}
      {!fluid && !isEditing && hasExpandedHunks && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={collapseExpandedHunks}>
            <FoldVertical className="size-3.5 text-muted-foreground" />
            重新折叠展开的上下文
          </DropdownMenuItem>
        </>
      )}
      {canCopyHunk && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>当前改动块（#{Math.max(at, 0) + 1}）</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => copyCurrentHunk("patch")}>
            <Copy className="size-3.5 text-muted-foreground" />
            复制改动块 Patch
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copyCurrentHunk("old")}>
            <Copy className="size-3.5 text-muted-foreground" />
            复制旧侧代码
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copyCurrentHunk("new")}>
            <Copy className="size-3.5 text-muted-foreground" />
            复制新侧代码
          </DropdownMenuItem>
        </>
      )}
    </>
  ) : undefined;

  return (
    <>
      <ViewerHeader
        worktree={worktree}
        path={path}
        line={selectedLines?.start ?? stops[Math.max(at, 0)]?.line ?? null}
        lines={selectedLines}
        hideLineHistory
        hideBlame
        hideWrap={hideViewControls}
        primary={primary}
        moreMenu={diffMoreMenu}
        leading={leading}
        modeSwitch={modeSwitch}
      >
        {stats && (
          <span className="flex items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
            {stats.created && <span className="font-sans text-muted-foreground">新文件</span>}
            {stats.removed && <span className="font-sans text-muted-foreground">已删除</span>}
            <span className="text-git-add">+{stats.add}</span>
            <span className="text-git-del">−{stats.del}</span>
          </span>
        )}
        {stops.length > 0 && (
          <span className="ml-0.5 flex items-center">
            <IconAction label="上一处改动" onClick={() => go(-1)}>
              <ArrowUp className="size-3.5" />
            </IconAction>
            <span className="min-w-9 text-center text-[11.5px] text-muted-foreground tabular-nums">
              {at < 0 ? stops.length : `${at + 1}/${stops.length}`}
            </span>
            <IconAction label="下一处改动" onClick={() => go(1)}>
              <ArrowDown className="size-3.5" />
            </IconAction>
            {canRevertHunk && (
              <IconAction
                label={`还原第 ${Math.max(at, 0) + 1}/${stops.length} 处改动（写回旧侧内容，可撤销）`}
                disabled={reverting}
                onClick={revertCurrentHunk}
              >
                <Undo2 className="size-3.5" />
              </IconAction>
            )}
          </span>
        )}
        {undoCount > 0 && (
          <button
            type="button"
            disabled={undoing}
            onClick={undoLastRevert}
            title={`撤销最近一次改动块还原（${lastUndoLabel ?? "上次还原"}）；若文件已被并发修改会自动中止保护`}
            className="flex h-6 items-center gap-1 rounded-md bg-chrome-active px-1.5 text-[12px] text-foreground transition-colors hover:bg-chrome-hover disabled:opacity-45"
          >
            <RotateCcw className="size-3" />
            <span>撤销还原{undoCount > 1 ? ` (${undoCount})` : ""}</span>
          </button>
        )}
        {changedOnDisk ? (
          <span className="flex items-center gap-0.5 text-[12.5px]">
            <span className="px-1 text-caution" title="你编辑期间，文件在磁盘上被改过（可能是 agent）">
              磁盘上已变更
            </span>
            <button
              type="button"
              onClick={overwrite}
              className="h-6 rounded-md px-1.5 text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            >
              覆盖
            </button>
            <button
              type="button"
              onClick={discardEdit}
              className="h-6 rounded-md px-1.5 text-muted-foreground hover:bg-chrome-hover hover:text-foreground"
            >
              放弃修改
            </button>
          </span>
        ) : isEditing && dirty ? (
          <button
            type="button"
            onClick={save}
            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-signal hover:bg-chrome-hover"
            title="保存"
          >
            未保存
          </button>
        ) : (
          !isEditing &&
          dirty && (
            <span
              className="px-1 text-[12px] text-caution"
              title="此文件在代码视图有未保存草稿，当前 Diff 显示的是磁盘内容"
            >
              有未保存草稿
            </span>
          )
        )}
        {canEdit && (
          <IconAction
            label={isEditing ? "完成编辑（自动保存未存修改）" : "在 diff 右侧直接编辑工作区文件"}
            pressed={isEditing}
            onClick={toggleEdit}
          >
            <Pencil className="size-3.5" />
          </IconAction>
        )}
        {actions && (
          <>
            <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70" aria-hidden />
            {actions}
          </>
        )}
      </ViewerHeader>
      {banner}
      {fluidCommentBanner}
      {(() => {
        const activeFluidSnapshot = fluid
          ? fileDiff
            ? {
                diff: fileDiff,
                path,
                oldName: props.oldPath ?? path,
                only: stats?.created ? ("new" as const) : stats?.removed ? ("old" as const) : undefined,
                version,
              }
            : loading
              ? renderedSnapshot
              : null
          : null;
        const overlay = q.error ? (
          <Unviewable title="读取 diff 失败" detail={q.error.message} />
        ) : showLoadingOverlay ? (
          <Loading />
        ) : loading ? (
          activeFluidSnapshot ? (
            <FluidDiff
              worktree={worktree}
              path={activeFluidSnapshot.path}
              oldName={activeFluidSnapshot.oldName}
              diff={activeFluidSnapshot.diff}
              version={activeFluidSnapshot.version}
              only={activeFluidSnapshot.only}
              at={at}
              target={fluidTarget}
              lineTarget={fluidLineTarget}
              comments={comments}
            />
          ) : null
        ) : image && !placeholder ? (
          <ImageDiff {...image} />
        ) : reason ? (
          <Unviewable title={`${reason}，无法显示 diff`} />
        ) : placeholder ? (
          placeholder
        ) : unchanged === "whitespace" ? (
          <NoLineChanges
            title="只有空白变动"
            detail="已忽略空白（git diff -w）：去掉空白后，两边一样。"
            action={
              <Button variant="outline" size="sm" onClick={toggleIgnoreWhitespace}>
                显示空白变动
              </Button>
            }
          />
        ) : unchanged === "renamed" ? (
          <NoLineChanges title="只改了文件名" detail={`内容没变：${props.oldPath} → ${path}`} />
        ) : unchanged ? (
          <NoLineChanges
            title={{ created: "新建了一个空文件", removed: "删除了一个空文件", same: "内容没有变化" }[unchanged]}
          />
        ) : activeFluidSnapshot ? (
          <FluidDiff
            worktree={worktree}
            path={activeFluidSnapshot.path}
            oldName={activeFluidSnapshot.oldName}
            diff={activeFluidSnapshot.diff}
            version={activeFluidSnapshot.version}
            only={activeFluidSnapshot.only}
            at={at}
            target={fluidTarget}
            lineTarget={fluidLineTarget}
            comments={comments}
          />
        ) : null;
        const showDiff = !loading && overlay === null && !!fileDiff;
        const activeViewportDiff = fluid ? undefined : showDiff ? fileDiff : loading ? renderedDiff : undefined;
        return (
          <div className="relative flex min-h-0 flex-1 flex-col">
            {isEditing
              ? showDiff && (
                  <EditableCodeView
                    handleRef={editorHandle}
                    containerRef={setScroller}
                    className="min-h-0 flex-1 overflow-auto bg-code-bg outline-none focus-visible:outline-none"
                    items={editItems}
                    onItemEditChange={onItemEditChange}
                    renderAnnotation={
                      comments
                        ? (...[annotation, data]: CodeViewAnnotationArgs<undefined>) =>
                            comments.render(annotation as DiffLineAnnotation, data as FileDiffMetadata)
                        : undefined
                    }
                    options={{
                      ...codeOptions,
                      themeType,
                      itemMetrics: { lineHeight },
                      diffStyle: style === "unified" ? "unified" : "split",
                      enableGutterUtility: false,
                      overflow: wrap ? "wrap" : "scroll",
                      disableFileHeader: true,
                      lineHoverHighlight: "both",
                      lineDiffType: inline,
                      diffIndicators: indicators,
                      hunkSeparators: "line-info",
                      expansionLineCount: 20,
                      enableLineSelection: true,
                      onLineSelected,
                      onTokenClick: tokenClickOption(path, goToDefinition, findReferences),
                    }}
                  />
                )
              : activeViewportDiff && (
                  <ViewportDiff
                    handleRef={diffHandle}
                    scrollerRef={setScroller}
                    diff={activeViewportDiff}
                    diffStyle={style === "unified" ? "unified" : "split"}
                    wrap={wrap}
                    lineHeight={lineHeight}
                    lineDiffType={inlineMode}
                    diffIndicators={indicators}
                    selectedLines={rawSelection}
                    onLineSelected={onLineSelected}
                    enableGutterUtility={!!comments}
                    onGutterUtilityClick={onGutterUtilityClick}
                    annotations={comments?.annotations}
                    renderAnnotation={renderViewportAnnotation}
                    onTokenClick={onViewportTokenClick}
                    onHasExpandedChange={setHasExpandedHunks}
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

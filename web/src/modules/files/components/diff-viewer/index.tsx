"use client";

import type { DiffLineAnnotation, FileDiffMetadata } from "@pierre/diffs";
import { Editor as CodeEditor } from "@pierre/diffs/edit";
import { CodeView, type CodeViewAnnotationArgs, type CodeViewDiffItem, EditProvider } from "@pierre/diffs/react";
import { ArrowDown, ArrowUp, Info, Pencil, Pilcrow, Undo2 } from "lucide-react";
import type { ComponentProps } from "react";

import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { codeOptions } from "@/lib/highlight";
import type { Preferences } from "@/lib/state/preferences";
import { cn } from "@/lib/utils";

import { tokenClickOption } from "../../libs";
import { FluidDiff } from "../fluid-diff";
import { IconAction } from "../icon-action";
import { ImageDiff } from "../image-diff";
import { ViewerHeader } from "../viewer-header";
import { Loading, NoLineChanges, Unviewable } from "../viewer-states";
import { DIFF_LAYOUTS } from "./constants";
import type { Props } from "./types";
import { useService } from "./use-service";

export { COMMIT_DIFF_LAYOUTS } from "./constants";
export type { DiffComments, DiffSource } from "./types";
export { useDiffStyle } from "./use-service";

const EMPTY_ITEMS: CodeViewDiffItem[] = [];
const createCodeEditor: ComponentProps<typeof EditProvider>["createEditor"] = (type, options, key) =>
  new CodeEditor(type, options, key);

export function DiffViewer(props: Props) {
  const { path, worktree, banner, leading, actions, modeSwitch, comments, placeholder, primary, reviewMode } = props;
  const {
    handle,
    setScroller,
    goToDefinition,
    findReferences,
    canEdit,
    canRevertHunk,
    reverting,
    revertCurrentHunk,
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
    inline,
    indicators,
    q,
    items,
    onGutterUtilityClick,
    reason,
    image,
    fluid,
    fluidTarget,
    fluidLineTarget,
    fileDiff,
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

  const layoutOptions = reviewMode
    ? DIFF_LAYOUTS.map((opt) => ({
        ...opt,
        hint: `${"hint" in opt ? opt.hint : opt.label}（按 M 切换）`,
      }))
    : DIFF_LAYOUTS;

  return (
    <>
      {banner}
      <ViewerHeader
        worktree={worktree}
        path={path}
        line={stops[Math.max(at, 0)]?.line ?? null}
        hideBlame
        primary={primary}
        compactActions={reviewMode}
        moreActive={ignoreWhitespace}
        moreMenu={
          reviewMode ? (
            <DropdownMenuCheckboxItem checked={ignoreWhitespace} onCheckedChange={toggleIgnoreWhitespace}>
              忽略空白（git diff -w）
            </DropdownMenuCheckboxItem>
          ) : undefined
        }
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
            <IconAction label="上一处改动" keys={reviewMode ? "P / ⇧F7" : "⇧F7"} onClick={() => go(-1)}>
              <ArrowUp className="size-3.5" />
            </IconAction>
            <span className="min-w-9 text-center text-[11.5px] text-muted-foreground tabular-nums">
              {at < 0 ? stops.length : `${at + 1}/${stops.length}`}
            </span>
            <IconAction label="下一处改动" keys={reviewMode ? "N / F7" : "F7"} onClick={() => go(1)}>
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
            title="保存（⌘S）"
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
        {(!reviewMode || ignoreWhitespace) && (
          <IconAction label="忽略空白（git diff -w）" pressed={ignoreWhitespace} onClick={toggleIgnoreWhitespace}>
            <Pilcrow className="size-3.5" />
          </IconAction>
        )}
        {!image && (
          <Segmented
            label="对比布局"
            iconOnly
            value={style}
            options={layoutOptions}
            onChange={(v) => setStyle(v as Preferences["diffStyle"])}
          />
        )}
        {actions && (
          <>
            <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70" aria-hidden />
            {actions}
          </>
        )}
      </ViewerHeader>
      {fluidCommentBanner}
      {(() => {
        const loading = !q.error && !q.data;
        const overlay = q.error ? (
          <Unviewable title="读取 diff 失败" detail={q.error.message} />
        ) : loading ? (
          <Loading />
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
        ) : fluid && fileDiff ? (
          <FluidDiff
            worktree={worktree}
            path={path}
            oldName={props.oldPath ?? path}
            diff={fileDiff}
            version={version}
            only={stats?.created ? "new" : stats?.removed ? "old" : undefined}
            at={at}
            target={fluidTarget}
            lineTarget={fluidLineTarget}
            comments={comments}
          />
        ) : null;
        const showCodeView = overlay === null;
        return (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <EditProvider createEditor={createCodeEditor}>
              <CodeView
                ref={handle}
                containerRef={setScroller}
                // Keep CodeView mounted across file switches and brief loads so WebKit reuses its compositing layers.
                className={cn(
                  "min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-none",
                  !showCodeView && !loading && "hidden",
                )}
                items={showCodeView ? items : EMPTY_ITEMS}
                onItemEditChange={isEditing ? onItemEditChange : undefined}
                // every item of this view is a diff, so each annotation comes with its file diff
                renderAnnotation={
                  comments
                    ? (...[annotation, data]: CodeViewAnnotationArgs<undefined>) =>
                        comments.render(annotation as DiffLineAnnotation, data as FileDiffMetadata)
                    : undefined
                }
                options={{
                  ...codeOptions,
                  themeType,
                  // keep the virtualizer's row height in sync with the CSS line height
                  itemMetrics: { lineHeight },
                  diffStyle: style === "unified" ? "unified" : "split",
                  // comments: a "+" beside the hovered line's number; drag it over lines to comment on several
                  enableGutterUtility: !!comments,
                  onGutterUtilityClick,
                  overflow: wrap ? "wrap" : "scroll",
                  disableFileHeader: true,
                  lineHoverHighlight: "both",
                  // VS Code diff editor: word-level highlights, gutter bars, unchanged
                  // regions collapsed behind "N 行未修改" separators that expand
                  lineDiffType: inline,
                  diffIndicators: indicators,
                  hunkSeparators: "line-info",
                  expansionLineCount: 20,
                  enableLineSelection: true,
                  onTokenClick: tokenClickOption(path, goToDefinition, findReferences),
                }}
              />
            </EditProvider>
            {overlay && (
              <div className={cn("flex min-h-0 flex-1 flex-col", loading && "absolute inset-0 bg-island")}>
                {overlay}
              </div>
            )}
          </div>
        );
      })()}
    </>
  );
}

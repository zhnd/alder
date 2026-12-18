"use client";

import { ChevronLeft, ChevronRight, FileCode2, GitCommitHorizontal, MoreHorizontal, PanelLeft, X } from "lucide-react";

import { ViewportMultiDiff } from "@/components/code-surface/viewport-multi-diff";
import { TimeLabel } from "@/components/time-label";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { DiffViewer } from "@/modules/files/components/diff-viewer";

import { ChangedFiles } from "../changed-files";
import { CommitHeader } from "../commit-header";
import { CommitTree } from "../commit-tree";
import { FileViewToggle } from "../file-view-toggle";
import { StripButton } from "../strip-button";
import type { Props } from "./types";
import { useService } from "./use-service";

/**
 * One commit in a two-pane dialog: a collapsible file tree/list on the left,
 * and either a single-file Fluid diff (connected columns) or the full
 * multi-file commit diff list (split / unified) on the right.
 */
export function CommitView(props: Props) {
  const { worktree, sha } = props;
  const {
    handle,
    setScroller,
    onOpenCommit,
    onOpenRevision,
    onOpenFile,
    onClose,
    wrap,
    toggleWrap,
    ignoreWhitespace,
    toggleIgnoreWhitespace,
    detail,
    patch,
    style,
    isFluid,
    layouts,
    onStyleChange,
    parsedFiles,
    defaultCollapsed,
    onHydrateFile,
    scrollToFile,
    activeFile,
    selectedFile,
    selectedIndex,
    fileCount,
    fluidSource,
    stepFile,
    fileView,
    setFileView,
    sidebarTab,
    setSidebarTab,
    layout,
    filesPanel,
    filesCollapsed,
    setFilesCollapsed,
    toggleFiles,
    add,
    del,
    lineHeight,
    inlineMode,
    indicators,
  } = useService(props);

  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/70 px-3 text-[13px]">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={filesCollapsed ? "显示文件列表" : "隐藏文件列表"}
              aria-pressed={!filesCollapsed}
              onClick={toggleFiles}
              className={cn("size-6 text-muted-foreground", !filesCollapsed && "bg-chrome-active text-foreground")}
            >
              <PanelLeft className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{filesCollapsed ? "显示文件列表" : "隐藏文件列表"}</TooltipContent>
        </Tooltip>
        <GitCommitHorizontal className="ml-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-muted-foreground">提交</span>
        <span className="shrink-0 font-mono">{sha.slice(0, 7)}</span>
        {detail.data && <span className="min-w-0 truncate text-muted-foreground">{detail.data.subject}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="更多视图操作"
                    className="size-6 text-muted-foreground hover:text-foreground"
                  >
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>视图选项</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>差异布局</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={style} onValueChange={onStyleChange}>
                {layouts.map((opt) => (
                  <DropdownMenuRadioItem key={opt.value} value={opt.value}>
                    <opt.icon className="size-3.5 text-muted-foreground" />
                    {opt.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={ignoreWhitespace} onCheckedChange={toggleIgnoreWhitespace}>
                忽略空白（git diff -w）
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={wrap} onCheckedChange={toggleWrap}>
                自动换行
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="关闭"
                onClick={onClose}
                className="size-6 text-muted-foreground"
              >
                <X className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>关闭</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {detail.error ? (
        <p className="p-6 text-sm text-destructive">读取提交失败：{detail.error.message}</p>
      ) : !detail.data ? (
        <div className="space-y-3 p-8">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : (
        <ResizablePanelGroup className="min-h-0 flex-1" {...layout}>
          <ResizablePanel
            id="commit-files"
            panelRef={filesPanel}
            collapsible
            collapsedSize="0px"
            defaultSize="280px"
            minSize="200px"
            maxSize="42%"
            groupResizeBehavior="preserve-pixel-size"
            onResize={(size) => setFilesCollapsed(size.inPixels === 0)}
          >
            <aside className="flex h-full flex-col bg-chrome" aria-label="提交文件">
              <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 px-2.5 text-[12px]">
                <div className="flex items-center rounded-md bg-chrome-hover/70 p-0.5">
                  <button
                    type="button"
                    aria-pressed={sidebarTab === "changed"}
                    onClick={() => setSidebarTab("changed")}
                    className={cn(
                      "rounded px-2 py-0.5 transition-colors",
                      sidebarTab === "changed"
                        ? "bg-background font-medium text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    改动 ({detail.data.files.length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={sidebarTab === "tree"}
                    onClick={() => setSidebarTab("tree")}
                    className={cn(
                      "rounded px-2 py-0.5 transition-colors",
                      sidebarTab === "tree"
                        ? "bg-background font-medium text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    全部文件
                  </button>
                </div>
                {sidebarTab === "changed" && (
                  <>
                    <span className="font-mono text-[11.5px] font-normal text-muted-foreground tabular-nums">
                      <span className="text-git-add">+{add}</span> <span className="text-git-del">−{del}</span>
                    </span>
                    <span className="ml-auto">
                      <FileViewToggle view={fileView} onChange={setFileView} />
                    </span>
                  </>
                )}
              </div>
              {sidebarTab === "changed" ? (
                <ChangedFiles
                  className="px-1.5 py-1.5"
                  files={detail.data.files}
                  view={fileView}
                  selectedPath={activeFile}
                  onOpen={(f) => scrollToFile(f.path)}
                />
              ) : (
                <CommitTree
                  worktree={worktree}
                  sha={sha}
                  changedFiles={detail.data.files}
                  onOpenFile={(path) => onOpenRevision(sha, path)}
                />
              )}
            </aside>
          </ResizablePanel>
          <ResizableHandle className="bg-border" />
          <ResizablePanel id="commit-diffs" minSize="360px">
            {isFluid ? (
              selectedFile && fluidSource ? (
                <div className="flex h-full min-h-0 flex-col">
                  <DiffViewer
                    worktree={worktree}
                    path={selectedFile.path}
                    oldPath={selectedFile.old_path ?? null}
                    source={fluidSource}
                    hideViewControls
                    banner={
                      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/70 bg-muted/40 px-3 text-[12px] text-muted-foreground">
                        <span className="truncate font-medium text-foreground/85">{detail.data.author}</span>
                        <TimeLabel sec={detail.data.time} className="shrink-0" />
                        {detail.data.parents.length > 0 && (
                          <span className="flex shrink-0 items-center gap-1">
                            <span>· 父提交</span>
                            {detail.data.parents.slice(0, 2).map((p) => (
                              <button
                                key={p}
                                type="button"
                                onClick={() => onOpenCommit(p)}
                                className="font-mono text-signal hover:underline"
                              >
                                {p.slice(0, 7)}
                              </button>
                            ))}
                          </span>
                        )}
                        <div className="ml-auto flex shrink-0 items-center gap-1">
                          {fileCount > 1 && selectedIndex >= 0 && (
                            <>
                              <StripButton
                                label="上一个文件"
                                onClick={() => stepFile(-1)}
                                disabled={selectedIndex === 0}
                              >
                                <ChevronLeft className="size-3.5" />
                              </StripButton>
                              <span className="min-w-12 text-center text-[11.5px] tabular-nums">
                                {selectedIndex + 1} / {fileCount}
                              </span>
                              <StripButton
                                label="下一个文件"
                                onClick={() => stepFile(1)}
                                disabled={selectedIndex === fileCount - 1}
                              >
                                <ChevronRight className="size-3.5" />
                              </StripButton>
                            </>
                          )}
                          {selectedFile.status !== "D" && (
                            <StripButton
                              label="查看这个版本的完整文件"
                              onClick={() => onOpenRevision(sha, selectedFile.path)}
                            >
                              <FileCode2 className="size-3.5" />
                            </StripButton>
                          )}
                        </div>
                      </div>
                    }
                    dialog
                  />
                </div>
              ) : (
                <div className="h-full overflow-auto">
                  <CommitHeader
                    c={detail.data}
                    truncated={false}
                    loadingPatch={false}
                    showFiles={false}
                    onOpenCommit={onOpenCommit}
                    onFile={scrollToFile}
                    onOpenFile={onOpenFile}
                  />
                </div>
              )
            ) : (
              <ViewportMultiDiff
                handleRef={handle}
                scrollerRef={setScroller}
                files={parsedFiles}
                defaultCollapsed={defaultCollapsed}
                diffStyle={style === "unified" ? "unified" : "split"}
                wrap={wrap}
                lineHeight={lineHeight}
                lineDiffType={inlineMode}
                diffIndicators={indicators}
                onHydrateFile={onHydrateFile}
                header={
                  <CommitHeader
                    c={detail.data}
                    truncated={!!patch.data?.truncated}
                    loadingPatch={!patch.data}
                    showFiles={filesCollapsed}
                    onOpenCommit={onOpenCommit}
                    onFile={scrollToFile}
                    onOpenFile={onOpenFile}
                  />
                }
              />
            )}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
    </>
  );
}

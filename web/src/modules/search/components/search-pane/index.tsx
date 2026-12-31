"use client";

import { CaseSensitive, Filter, GitCompareArrows, Regex, Search, WholeWord, X } from "lucide-react";

import { PaneHeader, PaneMessage, PaneSkeleton } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SEARCH_FIELD } from "@/lib/styles";
import { cn } from "@/lib/utils";

import { QueryInput } from "../query-input";
import { Results } from "../results";
import { SearchToggle } from "../search-toggle";
import { useService } from "./use-service";

/** The search view's side bar: content search over the worktree, results grouped by file. */
export function SearchPane() {
  const {
    worktree,
    git,
    onOpen,
    state,
    q,
    result,
    headerHint,
    errorMessage,
    isRegexError,
    isMissingDirError,
    hasScopeFilters,
    changedOnly,
    onToggleChangedOnly,
    pathFilterOpen,
    pathFilterInputRef,
    pathFilter,
    committedPathFilter,
    setPathFilter,
    clearPathFilter,
    flushPathFilter,
    togglePathFilter,
    clearAllFilters,
    onToggle,
    onClearDir,
    onPaneKeyDown,
    resultKey,
  } = useService();

  return (
    <section aria-label="全局搜索" className="flex min-h-0 flex-1 flex-col" onKeyDown={onPaneKeyDown}>
      <PaneHeader title="搜索" hint={headerHint}>
        {git && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="仅在改动文件中搜索"
                aria-pressed={changedOnly}
                onClick={onToggleChangedOnly}
                className={cn(
                  "size-6 text-muted-foreground",
                  changedOnly && "bg-signal-soft text-signal hover:bg-signal/20 hover:text-signal",
                )}
              >
                <GitCompareArrows className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>仅在工作区改动文件中搜索</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="按路径筛选文件"
              aria-pressed={pathFilterOpen || !!committedPathFilter}
              onClick={togglePathFilter}
              className={cn(
                "size-6 text-muted-foreground",
                (pathFilterOpen || committedPathFilter) && "bg-chrome-active text-foreground",
              )}
            >
              <Filter className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {pathFilterOpen ? "收起路径筛选框" : "按路径包含/排除（支持 * 通配与 ! 排除）"}
          </TooltipContent>
        </Tooltip>
      </PaneHeader>
      <div className="space-y-1.5 px-2.5 pb-2">
        <InputGroup className={cn(SEARCH_FIELD, "h-8", isRegexError && "border-destructive ring-destructive/20")}>
          <InputGroupAddon>
            <Search className="size-3.5" />
          </InputGroupAddon>
          <QueryInput worktree={worktree} invalid={isRegexError} />
          <InputGroupAddon align="inline-end" className="gap-0.5 pr-1">
            <SearchToggle
              flag="case_sensitive"
              icon={CaseSensitive}
              label="区分大小写 (⌥⌘C)"
              pressed={state.case_sensitive}
              onToggle={onToggle}
            />
            <SearchToggle
              flag="whole_word"
              icon={WholeWord}
              label="全字匹配 (⌥⌘W)"
              pressed={state.whole_word}
              onToggle={onToggle}
            />
            <SearchToggle
              flag="regex"
              icon={Regex}
              label="正则表达式 (⌥⌘R)"
              pressed={state.regex}
              onToggle={onToggle}
            />
          </InputGroupAddon>
        </InputGroup>
        {pathFilterOpen && (
          <InputGroup className={cn(SEARCH_FIELD, "h-7")}>
            <InputGroupAddon>
              <Filter className="size-3" />
            </InputGroupAddon>
            <InputGroupInput
              ref={pathFilterInputRef}
              value={pathFilter}
              onChange={(e) => setPathFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") flushPathFilter();
                else if (e.key === "Escape") {
                  e.preventDefault();
                  if (pathFilter) clearPathFilter();
                  else togglePathFilter();
                }
              }}
              placeholder="路径过滤：如 *.tsx !test"
              aria-label="按路径包含或排除文件"
              className="font-mono text-[12px]"
            />
            {pathFilter && (
              <InputGroupAddon align="inline-end" className="pr-1">
                <button
                  type="button"
                  aria-label="清空路径筛选"
                  onClick={clearPathFilter}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-chrome-active hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </InputGroupAddon>
            )}
          </InputGroup>
        )}
        {(state.dir || changedOnly || (!pathFilterOpen && committedPathFilter)) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
            <span>范围</span>
            {changedOnly && (
              <span className="flex items-center gap-1 rounded-md bg-signal-soft py-0.5 pr-1 pl-2 font-medium text-signal">
                <span>仅改动文件</span>
                <button
                  type="button"
                  aria-label="取消仅搜改动文件"
                  title="搜索全部文件"
                  onClick={onToggleChangedOnly}
                  className="rounded p-0.5 hover:bg-signal/15"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            {state.dir && (
              <span className="flex min-w-0 items-center gap-1 rounded-md bg-chrome-active py-0.5 pr-1 pl-2 text-foreground">
                <span className="truncate font-mono text-[11.5px]" title={state.dir}>
                  {state.dir}/
                </span>
                <button
                  type="button"
                  aria-label="搜索全部目录"
                  title="搜索全部目录"
                  onClick={onClearDir}
                  className="rounded p-0.5 hover:bg-foreground/10"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            {!pathFilterOpen && committedPathFilter && (
              <span className="flex min-w-0 items-center gap-1 rounded-md bg-chrome-active py-0.5 pr-1 pl-2 text-foreground">
                <span className="truncate font-mono text-[11.5px]" title={committedPathFilter}>
                  {committedPathFilter}
                </span>
                <button
                  type="button"
                  aria-label="清空路径筛选"
                  title="清空路径筛选"
                  onClick={clearPathFilter}
                  className="rounded p-0.5 hover:bg-foreground/10"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
          </div>
        )}
      </div>
      {errorMessage ? (
        <div className="space-y-1.5 px-3 py-2 text-[12.5px]">
          <p className="text-destructive">{errorMessage}</p>
          {isMissingDirError && (
            <Button variant="outline" size="sm" onClick={onClearDir} className="h-7 px-2 text-[12px]">
              清除目录范围
            </Button>
          )}
        </div>
      ) : !q ? (
        <PaneMessage>输入后实时搜索，遵守 .gitignore，跳过二进制和大文件</PaneMessage>
      ) : !result.data ? (
        <PaneSkeleton rows={6} />
      ) : (
        <Results
          key={resultKey}
          snapshotKey={resultKey}
          data={result.data}
          stale={result.isFetching}
          hasFilters={hasScopeFilters}
          onClearFilters={clearAllFilters}
          onOpen={onOpen}
        />
      )}
    </section>
  );
}

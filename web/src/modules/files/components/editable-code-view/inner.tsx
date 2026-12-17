"use client";

import { i18n } from "@pierre/diffs";
import { Editor as CodeEditor } from "@pierre/diffs/edit";
import {
  CodeView,
  type CodeViewAnnotationArgs,
  type CodeViewDiffItem,
  type CodeViewFileItem,
  type CodeViewHandle,
  type CodeViewProps,
  type CodeViewReactOptions,
  EditProvider,
} from "@pierre/diffs/react";
import type { ComponentProps, ReactNode, RefObject } from "react";

import { registerCodeThemes } from "@/lib/code-themes";
import { HIGHLIGHTER } from "@/lib/highlight";

import { useService } from "./use-service";

registerCodeThemes(HIGHLIGHTER);

i18n.set({
  locale: "zh-CN",
  messages: {
    unmodifiedLines: "{count} 行未修改",
    unknownUnmodifiedLines: "可能还有更多未修改的内容",
    expandAll: "全部展开",
    expandLine: "显示整行",
    noNewlineAtEndOfFile: "文件末尾没有换行符",
    searchPlaceholder: "查找",
    replacePlaceholder: "替换",
    noSearchResults: "无结果",
    searching: "查找中…",
    searchResultCount: "{count} 个结果",
    searchResultPosition: "第 {index} 项，共 {count} 项",
    matchCase: "区分大小写",
    wholeWord: "全字匹配",
    regularExpression: "使用正则表达式",
    previousMatch: "上一个匹配项",
    nextMatch: "下一个匹配项",
    closeSearch: "关闭",
  },
});

const createCodeEditor: ComponentProps<typeof EditProvider>["createEditor"] = (type, options, key) =>
  new CodeEditor(type, options, key);

export type EditableCodeViewProps = {
  handleRef: RefObject<CodeViewHandle<undefined, undefined> | null>;
  containerRef?: (el: HTMLDivElement | null) => void;
  className?: string;
  items: CodeViewFileItem[] | CodeViewDiffItem[];
  onItemEditChange?: CodeViewProps<undefined, undefined>["onItemEditChange"];
  renderAnnotation?: (...args: CodeViewAnnotationArgs<undefined>) => ReactNode;
  options: CodeViewReactOptions<undefined, undefined>;
};

/**
 * Lazy-loaded `@pierre/diffs` edit surface, mounted ONLY while the user is
 * actively editing a file or diff right-hand side. Unmounting tears down the
 * Shadow DOM and editor immediately; read-only views never load this chunk.
 */
export function EditableCodeViewInner({
  handleRef,
  containerRef,
  className,
  items,
  onItemEditChange,
  renderAnnotation,
  options,
}: EditableCodeViewProps) {
  const { theme } = useService();
  return (
    <EditProvider createEditor={createCodeEditor}>
      <CodeView<undefined, undefined>
        ref={handleRef}
        containerRef={containerRef}
        className={className}
        items={items}
        onItemEditChange={onItemEditChange}
        renderAnnotation={renderAnnotation}
        options={{ ...options, theme }}
      />
    </EditProvider>
  );
}

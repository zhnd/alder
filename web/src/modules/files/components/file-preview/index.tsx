"use client";

import dynamic from "next/dynamic";

import { cn } from "@/lib/utils";

import { formatSize, unrenderable } from "../../libs";
import { ViewerHeader } from "../viewer-header";
import { Loading, Unviewable } from "../viewer-states";
import type { Props } from "./types";
import { useService } from "./use-service";

// Markdown brings react-markdown, KaTeX and (on demand) Mermaid: loaded only when a Markdown file opens
const MarkdownPreview = dynamic(() => import("../markdown-preview").then((m) => m.MarkdownPreview), {
  ssr: false,
  loading: () => <Loading />,
});

/**
 * A file shown as what it is rather than as text: an image (on a checkerboard,
 * fitted or at its own size), a PDF (in the browser's own viewer), or Markdown
 * rendered.
 */
export function FilePreview(props: Props) {
  const { worktree, path, kind, modeSwitch } = props;
  const { q, url, markdown, fit, toggleFit, size, broken, onImageLoad, onImageError } = useService(props);
  const image = kind === "image" || kind === "svg";

  return (
    <>
      <ViewerHeader worktree={worktree} path={path} hideBlame hideWrap modeSwitch={modeSwitch}>
        {q.data && (
          <span className="mr-1 flex items-center gap-2 text-[11.5px] text-muted-foreground tabular-nums">
            {image && size && (
              <button
                type="button"
                onClick={toggleFit}
                className="rounded px-1 hover:bg-chrome-active hover:text-foreground"
                title={fit ? "按原始大小显示" : "缩放到窗口大小"}
              >
                {size.w} × {size.h}　{fit ? "适应窗口" : "原始大小"}
              </button>
            )}
            {formatSize(q.data.size)}
          </span>
        )}
      </ViewerHeader>
      {q.error ? (
        <Unviewable title="读取失败" detail={q.error.message} />
      ) : !q.data || !url ? (
        <Loading />
      ) : kind === "markdown" && q.data.kind !== "text" ? (
        <Unviewable title={unrenderable(q.data) ?? "无法渲染"} detail="Alder 只渲染文本格式的 Markdown" />
      ) : kind === "markdown" ? (
        markdown !== null && <MarkdownPreview worktree={worktree} path={path} content={markdown} />
      ) : kind === "pdf" ? (
        <iframe src={url} title={path} className="min-h-0 flex-1 border-0 bg-white" />
      ) : broken ? (
        <Unviewable title="无法显示这张图片" detail="文件可能已损坏，或者超过了 50 MB 的预览上限" />
      ) : (
        <div className="checkerboard flex min-h-0 flex-1 overflow-auto">
          <button
            type="button"
            onClick={toggleFit}
            title={fit ? "按原始大小显示" : "缩放到窗口大小"}
            className={cn("m-auto shrink-0", fit ? "max-h-full max-w-full cursor-zoom-in p-6" : "cursor-zoom-out")}
          >
            {/* biome-ignore lint/performance/noImgElement: a plain file of the worktree, not an optimizable asset */}
            <img
              src={url}
              alt={path}
              onLoad={onImageLoad}
              onError={onImageError}
              className={cn(fit ? "max-h-[calc(100vh-12rem)] max-w-full object-contain" : "max-w-none")}
            />
          </button>
        </div>
      )}
    </>
  );
}

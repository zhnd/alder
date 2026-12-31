"use client";

import "katex/dist/katex.min.css";

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { FindBar } from "@/components/code-surface/find-bar";
import { cn } from "@/lib/utils";

import { CodeBlock } from "../code-block";
import { MermaidDiagram } from "../mermaid-diagram";
import { ALERTS, type AlertKind, fencedCode, remarkAlerts } from "./libs";
import { remarkSafeHtml } from "./safe-html";
import type { Props } from "./types";
import { useService } from "./use-service";

const REMARK = [remarkGfm, remarkMath, remarkAlerts, remarkSafeHtml];
// heading ids get a prefix, so they never collide with the workbench's own ids
const REHYPE = [[rehypeSlug, { prefix: "md-" }], rehypeKatex] as const;

type BodyProps = {
  frontMatter: string | null;
  body: string;
  imageSrc: (src: string | undefined) => string | undefined;
  linkProps: (href: string | undefined) => Record<string, unknown>;
};

// Memoized so TOC active-heading scroll updates never re-run ReactMarkdown or remount Mermaid/CodeBlock
const MarkdownBody = memo(function MarkdownBody({ frontMatter, body, imageSrc, linkProps }: BodyProps) {
  return (
    <>
      {frontMatter && <pre className="md-front-matter">{frontMatter}</pre>}
      <ReactMarkdown
        remarkPlugins={REMARK}
        rehypePlugins={REHYPE as never}
        components={{
          // keep the other attributes: footnote references carry the ids the back links jump to
          a: ({ node: _node, href, children, ...rest }) => (
            <a {...rest} {...linkProps(href)}>
              {children}
            </a>
          ),
          img: ({ src, alt, width, height, title }) => (
            // biome-ignore lint/performance/noImgElement: plain files of the worktree, not optimizable assets
            <img
              src={imageSrc(typeof src === "string" ? src : undefined)}
              alt={alt ?? ""}
              width={width}
              height={height}
              title={title}
            />
          ),
          pre: ({ node }) => {
            const { lang, code } = fencedCode(node as never);
            return lang === "mermaid" ? <MermaidDiagram code={code} /> : <CodeBlock code={code} lang={lang} />;
          },
          blockquote: ({ children, ...rest }) => {
            const kind = (rest as Record<string, unknown>)["data-alert"] as AlertKind | undefined;
            if (!kind || !(kind in ALERTS)) return <blockquote>{children}</blockquote>;
            return (
              <div className="md-alert" data-alert={kind}>
                <p className="md-alert-title">{ALERTS[kind]}</p>
                {children}
              </div>
            );
          },
        }}
      >
        {body}
      </ReactMarkdown>
    </>
  );
});

/**
 * A Markdown file rendered: GitHub flavour (tables, task lists,
 * strikethrough, autolinks, footnotes, alerts), math, Mermaid diagrams and
 * highlighted code blocks. YAML front matter shows apart, as a small block.
 * HTML written in the file is not rendered, so nothing in it runs. Relative
 * links open the file in Alder, `#heading` links scroll, relative images
 * load from the worktree.
 */
export function MarkdownPreview(props: Props) {
  const {
    setScrollEl,
    setArticleEl,
    headings,
    minLevel,
    activeId,
    scrollToHeading,
    imageSrc,
    linkProps,
    frontMatter,
    body,
    find,
  } = useService(props);
  return (
    <div className="@container relative flex min-h-0 flex-1">
      <FindBar
        open={find.open}
        options={find.options}
        matchCount={find.matchCount}
        activeIndex={find.activeIndex}
        invalidRegex={find.invalidRegex}
        regexError={find.regexError}
        truncated={find.truncated}
        history={find.history}
        onCommitHistory={find.onCommitHistory}
        onChange={find.onChange}
        onStep={find.onStep}
        onClose={find.onClose}
        focusSeq={find.focusSeq}
      />
      <div
        ref={setScrollEl}
        tabIndex={-1}
        className="relative min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
        data-md-scroll
      >
        {find.fallbackRects.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-10" aria-hidden>
            {find.fallbackRects.map((r, idx) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: transient per-match client rects
                key={idx}
                className="alder-search-current absolute"
                style={{ top: r.top, left: r.left, width: r.width, height: r.height }}
              />
            ))}
          </div>
        )}
        <article ref={setArticleEl} className="md-preview mx-auto max-w-[52rem] px-10 py-8">
          <MarkdownBody frontMatter={frontMatter} body={body} imageSrc={imageSrc} linkProps={linkProps} />
        </article>
      </div>
      {headings.length >= 2 && (
        <nav
          aria-label="文档目录"
          className="hidden w-52 shrink-0 overflow-y-auto border-l border-border/60 px-3 py-6 @[920px]:block"
        >
          <p className="mb-2 px-1.5 text-[11px] font-medium text-muted-foreground">目录</p>
          <ul className="space-y-0.5">
            {headings.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => scrollToHeading(h.id)}
                  title={h.text}
                  style={{ paddingLeft: 6 + Math.max(0, h.level - minLevel) * 10 }}
                  className={cn(
                    "block w-full truncate rounded py-1 pr-1.5 text-left text-[12px] transition-colors hover:bg-chrome-hover hover:text-foreground",
                    activeId === h.id ? "bg-chrome-active font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

"use client";

import "katex/dist/katex.min.css";

import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { cn } from "@/lib/utils";

import { CodeBlock } from "../code-block";
import { MermaidDiagram } from "../mermaid-diagram";
import { ALERTS, type AlertKind, fencedCode, remarkAlerts } from "./libs";
import type { Props } from "./types";
import { useService } from "./use-service";

const REMARK = [remarkGfm, remarkMath, remarkAlerts];
// heading ids get a prefix, so they never collide with the workbench's own ids
const REHYPE = [[rehypeSlug, { prefix: "md-" }], rehypeKatex] as const;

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
    scrollRef,
    articleRef,
    headings,
    minLevel,
    activeId,
    scrollToHeading,
    imageSrc,
    linkProps,
    frontMatter,
    body,
  } = useService(props);
  return (
    <div className="@container flex min-h-0 flex-1">
      <div ref={scrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-md-scroll>
        <article ref={articleRef} className="md-preview mx-auto max-w-[52rem] px-10 py-8">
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
              // biome-ignore lint/performance/noImgElement: plain files of the worktree, not optimizable assets
              img: ({ src, alt }) => <img src={imageSrc(typeof src === "string" ? src : undefined)} alt={alt ?? ""} />,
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

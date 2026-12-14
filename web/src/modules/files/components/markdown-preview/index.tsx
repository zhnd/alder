"use client";

import "katex/dist/katex.min.css";

import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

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
  const { imageSrc, linkProps, frontMatter, body } = useService(props);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-md-scroll>
      <article className="md-preview mx-auto max-w-[52rem] px-10 py-8">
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
  );
}

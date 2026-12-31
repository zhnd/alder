import { type MouseEvent, useCallback, useEffect, useState } from "react";

import { api } from "@/api";
import { useTouches } from "@/modules/workbench/activity";

import { resolveRelative, safeDecode } from "../../libs";
import { useOpenFile } from "../../navigation";
import { splitFrontMatter } from "./libs";
import type { Props } from "./types";
import { useMarkdownFind } from "./use-markdown-find";

/** A URL with a scheme (`https:`, `mailto:`), or protocol-relative: not a file of the worktree. */
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|\/\/)/i;

export type TocHeading = { id: string; text: string; level: number };

export function useService({ worktree, path, content }: Props) {
  const openFile = useOpenFile();
  // when each file last changed (change stream): an image's URL changes with its own file
  const touches = useTouches(worktree);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [articleEl, setArticleEl] = useState<HTMLElement | null>(null);
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const { frontMatter, body } = splitFrontMatter(content);
  const find = useMarkdownFind(path, body, scrollEl, articleEl);

  // Read rendered heading elements so TOC ids match rehype-slug's exact slugs (including duplicates & CJK).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-scan headings whenever markdown body changes
  useEffect(() => {
    const article = articleEl;
    if (!article) return;
    const nodes = [...article.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id]")];
    const items = nodes
      .map((el) => ({
        id: el.id,
        text: (el.textContent ?? "").trim(),
        level: Number(el.tagName[1]) || 1,
      }))
      .filter((h) => h.text.length > 0);
    setHeadings(items);
    setActiveId(items[0]?.id ?? null);
  }, [body, articleEl]);

  useEffect(() => {
    const box = scrollEl;
    if (!box || headings.length < 2) return;
    const onScroll = () => {
      const top = box.getBoundingClientRect().top + 48;
      let current = headings[0]?.id ?? null;
      for (const h of headings) {
        const el = box.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`);
        if (el && el.getBoundingClientRect().top <= top) current = h.id;
        else break;
      }
      setActiveId(current);
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, [headings, scrollEl]);

  const scrollToHeading = (id: string) => {
    const box = scrollEl;
    const target = box?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!box || !target) return;
    box.scrollTo({
      top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top - 16,
      behavior: "smooth",
    });
    setActiveId(id);
  };

  /** An image: a file of the worktree through the raw endpoint, anything else as written. */
  const imageSrc = useCallback(
    (src: string | undefined) => {
      if (!src || EXTERNAL.test(src)) return src;
      const file = resolveRelative(path, src);
      return file ? api.rawUrl(worktree, file, { version: touches.find((t) => t.path === file)?.at }) : undefined;
    },
    [worktree, path, touches],
  );

  /** A link: `#id` scrolls, to a file of the worktree opens it in Alder, external ones open in a new tab. */
  const linkProps = useCallback(
    (href: string | undefined) => {
      if (!href) return { href };
      if (href.startsWith("#"))
        return {
          href,
          onClick: (e: MouseEvent<HTMLElement>) => {
            e.preventDefault();
            // headings carry rehype-slug's "md-" prefix, footnotes their own ids; look only
            // inside this preview, and scroll only its box (scrollIntoView would scroll the page too)
            const box = e.currentTarget.closest<HTMLElement>("[data-md-scroll]");
            const id = safeDecode(href.slice(1));
            const target =
              box?.querySelector<HTMLElement>(`#${CSS.escape(id)}`) ??
              box?.querySelector<HTMLElement>(`#${CSS.escape(`md-${id}`)}`);
            if (box && target)
              box.scrollTo({
                top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top - 16,
              });
          },
        };
      // a web page (or mail) opens in its own app, the browser
      if (EXTERNAL.test(href))
        return {
          href,
          onClick: (e: MouseEvent<HTMLElement>) => {
            e.preventDefault();
            void api.openUrl(href.startsWith("//") ? `https:${href}` : href);
          },
        };
      const file = resolveRelative(path, href);
      return {
        href,
        onClick: (e: MouseEvent<HTMLElement>) => {
          e.preventDefault();
          if (file) openFile(file);
        },
      };
    },
    [path, openFile],
  );

  const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 4);
  return {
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
  };
}

import type { MouseEvent } from "react";

import { api } from "@/api";
import { useTouches } from "@/modules/workbench/activity";

import { resolveRelative, safeDecode } from "../../libs";
import { useOpenFile } from "../../navigation";
import { splitFrontMatter } from "./libs";
import type { Props } from "./types";

/** A URL with a scheme (`https:`, `mailto:`), or protocol-relative: not a file of the worktree. */
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|\/\/)/i;

export function useService({ worktree, path, content }: Props) {
  const openFile = useOpenFile();
  // when each file last changed (change stream): an image's URL changes with its own file
  const touches = useTouches(worktree);

  /** An image: a file of the worktree through the raw endpoint, anything else as written. */
  const imageSrc = (src: string | undefined) => {
    if (!src || EXTERNAL.test(src)) return src;
    const file = resolveRelative(path, src);
    return file ? api.rawUrl(worktree, file, { version: touches.find((t) => t.path === file)?.at }) : undefined;
  };

  /** A link: `#id` scrolls, to a file of the worktree opens it in Alder, external ones open in a new tab. */
  const linkProps = (href: string | undefined) => {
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
  };

  const { frontMatter, body } = splitFrontMatter(content);
  return { imageSrc, linkProps, frontMatter, body };
}

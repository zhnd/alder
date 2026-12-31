/**
 * Zero-dependency, strict-whitelist remark plugin that safely renders common
 * README HTML constructs (`<p align="center">`, `<img width="..." />`,
 * `<a href="...">`, `<details><summary>`, `<br>`, `<kbd>`, `<sub>`, `<sup>`,
 * etc.) into HAST elements while stripping comments and blocking scripts,
 * styles, iframes, event handlers, and unsafe URLs.
 */

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
};

type HastElement = {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: HastChild[];
};

type HastText = { type: "text"; value: string };
type HastChild = HastElement | HastText;

const SAFE_TAGS = new Set([
  "p",
  "div",
  "span",
  "center",
  "br",
  "hr",
  "img",
  "picture",
  "source",
  "a",
  "details",
  "summary",
  "kbd",
  "sub",
  "sup",
  "mark",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "ins",
  "code",
  "pre",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "figure",
  "figcaption",
  "small",
  "abbr",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "source"]);
const DROP_CONTENT_TAGS = new Set(["script", "style", "iframe", "object", "embed", "noscript", "template"]);
const SAFE_ATTRS = new Set([
  "src",
  "srcset",
  "media",
  "alt",
  "title",
  "width",
  "height",
  "href",
  "align",
  "open",
  "colspan",
  "rowspan",
  "id",
]);

const SAFE_ALIGN = new Set(["left", "center", "right", "justify"]);
const UNSAFE_URL = /^\s*(?:javascript|vbscript|data\s*:\s*text\/html):/i;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, "\u00a0");
}

function parseAttributes(raw: string, tagName: string): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (tagName === "center") {
    props.style = "text-align: center";
  }
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m = attrRe.exec(raw);
  while (m) {
    const name = m[1].toLowerCase();
    const val = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    m = attrRe.exec(raw);

    if (name.startsWith("on") || !SAFE_ATTRS.has(name)) continue;
    if ((name === "href" || name === "src") && UNSAFE_URL.test(val)) continue;

    if (name === "align") {
      const a = val.toLowerCase();
      if (SAFE_ALIGN.has(a)) props.style = `text-align: ${a}`;
      continue;
    }
    if (name === "width" || name === "height") {
      if (/^\d+(?:px|%)?$/.test(val.trim())) props[name] = val.trim();
      continue;
    }
    if (name === "open") {
      props.open = true;
      continue;
    }
    if (name === "colspan") {
      const n = Number(val);
      if (Number.isInteger(n) && n > 0) props.colSpan = n;
      continue;
    }
    if (name === "rowspan") {
      const n = Number(val);
      if (Number.isInteger(n) && n > 0) props.rowSpan = n;
      continue;
    }
    props[name] = val;
  }
  return props;
}

type HtmlToken =
  | { kind: "text"; value: string }
  | { kind: "open"; tag: string; rawAttrs: string; selfClosing: boolean }
  | { kind: "close"; tag: string };

function tokenizeHtml(html: string): HtmlToken[] {
  // Strip HTML comments first
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, "");
  const out: HtmlToken[] = [];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\s*\/?)>/g;
  let last = 0;
  let m = tagRe.exec(cleaned);
  while (m) {
    if (m.index > last) out.push({ kind: "text", value: cleaned.slice(last, m.index) });
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] ?? "";
    const selfClosing = m[4].includes("/") || VOID_TAGS.has(tag);
    if (closing) out.push({ kind: "close", tag });
    else out.push({ kind: "open", tag, rawAttrs, selfClosing });
    last = tagRe.lastIndex;
    m = tagRe.exec(cleaned);
  }
  if (last < cleaned.length) out.push({ kind: "text", value: cleaned.slice(last) });
  return out;
}

/** Parses an HTML fragment into strictly whitelisted HAST children. */
export function parseSafeHtmlFragment(html: string): HastChild[] {
  const tokens = tokenizeHtml(html);
  const root: HastChild[] = [];
  const stack: { tag: string; children: HastChild[] }[] = [];
  let dropDepth = 0;
  let dropTag = "";

  const currentChildren = () => (stack.length > 0 ? stack[stack.length - 1].children : root);

  for (const tok of tokens) {
    if (dropDepth > 0) {
      if (tok.kind === "open" && tok.tag === dropTag && !tok.selfClosing) dropDepth++;
      else if (tok.kind === "close" && tok.tag === dropTag) dropDepth--;
      continue;
    }

    if (tok.kind === "text") {
      const decoded = decodeEntities(tok.value);
      if (decoded) currentChildren().push({ type: "text", value: decoded });
      continue;
    }

    if (tok.kind === "open") {
      if (DROP_CONTENT_TAGS.has(tok.tag)) {
        if (!tok.selfClosing) {
          dropTag = tok.tag;
          dropDepth = 1;
        }
        continue;
      }
      if (!SAFE_TAGS.has(tok.tag)) continue;
      const outTag = tok.tag === "center" ? "div" : tok.tag;
      const el: HastElement = {
        type: "element",
        tagName: outTag,
        properties: parseAttributes(tok.rawAttrs, tok.tag),
        children: [],
      };
      currentChildren().push(el);
      if (!tok.selfClosing) stack.push({ tag: tok.tag, children: el.children });
      continue;
    }

    // Closing tag: unwind stack if matching open tag exists
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].tag === tok.tag) {
        stack.length = i;
        break;
      }
    }
  }

  return root;
}

/** Detects a single standalone opening tag like `<details>` or `<p align="center">` (used to wrap sibling mdast nodes). */
function matchStandaloneOpenTag(html: string): { tag: string; rawAttrs: string } | null {
  const trimmed = html.replace(/<!--[\s\S]*?-->/g, "").trim();
  const m = trimmed.match(/^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)>$/);
  if (!m) return null;
  const tag = m[1].toLowerCase();
  if (!SAFE_TAGS.has(tag) || VOID_TAGS.has(tag)) return null;
  return { tag, rawAttrs: m[2] ?? "" };
}

function matchStandaloneCloseTag(html: string): string | null {
  const trimmed = html.replace(/<!--[\s\S]*?-->/g, "").trim();
  const m = trimmed.match(/^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>$/);
  if (!m) return null;
  return m[1].toLowerCase();
}

function hastChildToMdNode(child: HastChild): MdNode {
  if (child.type === "text") return { type: "text", value: child.value };
  return {
    type: "safeHtmlElement",
    data: {
      hName: child.tagName,
      hProperties: child.properties,
      hChildren: child.children,
    },
  };
}

function transformChildren(children: MdNode[]): MdNode[] {
  const out: MdNode[] = [];
  let i = 0;

  while (i < children.length) {
    const node = children[i];
    if (node.type !== "html" || typeof node.value !== "string") {
      if (node.children) node.children = transformChildren(node.children);
      out.push(node);
      i++;
      continue;
    }

    // Check if this is a standalone opening tag paired with a later closing tag among siblings
    const open = matchStandaloneOpenTag(node.value);
    if (open) {
      let depth = 1;
      let closeIdx = -1;
      for (let j = i + 1; j < children.length; j++) {
        const cand = children[j];
        if (cand.type === "html" && typeof cand.value === "string") {
          const nestedOpen = matchStandaloneOpenTag(cand.value);
          if (nestedOpen?.tag === open.tag) depth++;
          else if (matchStandaloneCloseTag(cand.value) === open.tag) {
            depth--;
            if (depth === 0) {
              closeIdx = j;
              break;
            }
          }
        }
      }
      if (closeIdx > i) {
        const inner = transformChildren(children.slice(i + 1, closeIdx));
        const outTag = open.tag === "center" ? "div" : open.tag;
        out.push({
          type: "safeHtmlWrapper",
          children: inner,
          data: {
            hName: outTag,
            hProperties: parseAttributes(open.rawAttrs, open.tag),
          },
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // Ignore stray closing tags or pure comments
    if (matchStandaloneCloseTag(node.value)) {
      i++;
      continue;
    }

    const parsed = parseSafeHtmlFragment(node.value);
    for (const child of parsed) {
      // Skip whitespace-only text emitted between block HTML tags
      if (child.type === "text" && child.value.trim() === "") continue;
      out.push(hastChildToMdNode(child));
    }
    i++;
  }

  return out;
}

/**
 * Remark plugin that safely converts whitelisted HTML in Markdown files into
 * real HAST elements while stripping scripts, comments, and unsafe attributes.
 */
export function remarkSafeHtml() {
  return (tree: MdNode) => {
    if (tree.children) tree.children = transformChildren(tree.children);
  };
}

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseSafeHtmlFragment, remarkSafeHtml } from "./safe-html";

describe("markdown safe-html", () => {
  it("parses centered README hero images with safe attributes", () => {
    const html = '<p align="center"><img src="./docs/logo.png" alt="Alder" width="128" onclick="alert(1)" /></p>';
    const nodes = parseSafeHtmlFragment(html);
    assert.equal(nodes.length, 1);
    const p = nodes[0];
    assert.equal(p.type, "element");
    if (p.type !== "element") return;
    assert.equal(p.tagName, "p");
    assert.equal(p.properties.style, "text-align: center");
    assert.equal(p.children.length, 1);

    const img = p.children[0];
    assert.equal(img.type, "element");
    if (img.type !== "element") return;
    assert.equal(img.tagName, "img");
    assert.equal(img.properties.src, "./docs/logo.png");
    assert.equal(img.properties.alt, "Alder");
    assert.equal(img.properties.width, "128");
    assert.equal(img.properties.onclick, undefined);
  });

  it("strips scripts, iframes, comments, and javascript: links", () => {
    const html =
      '<!-- secret comment --><script>evil()</script><iframe src="https://x"></iframe><a href="javascript:alert(1)">click</a><span>ok</span>';
    const nodes = parseSafeHtmlFragment(html);
    assert.equal(nodes.length, 2);
    const a = nodes[0];
    assert.equal(a.type, "element");
    if (a.type === "element") assert.equal(a.properties.href, undefined);
    const span = nodes[1];
    assert.equal(span.type, "element");
    if (span.type === "element") assert.equal(span.tagName, "span");
  });

  it("pairs split opening and closing wrapper tags around markdown siblings", () => {
    const tree: {
      type: string;
      children: {
        type: string;
        value?: string;
        children?: { type: string; value?: string; data?: Record<string, unknown> }[];
        data?: Record<string, unknown>;
      }[];
    } = {
      type: "root",
      children: [
        { type: "html", value: "<details>" },
        { type: "html", value: "<summary>More</summary>" },
        { type: "paragraph", children: [{ type: "text", value: "Markdown body" }] },
        { type: "html", value: "</details>" },
      ],
    };
    remarkSafeHtml()(tree);
    assert.equal(tree.children.length, 1);
    assert.equal(tree.children[0].data?.hName, "details");
    assert.equal(tree.children[0].children?.length, 2);
    assert.equal(tree.children[0].children?.[0].data?.hName, "summary");
    assert.equal(tree.children[0].children?.[1].type, "paragraph");
  });
});

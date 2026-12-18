// Editing a file: saving, auto-save, a file the agent changes meanwhile, closing with edits.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { eventually, startApp, type TestApp, typeInCode, typeInTextarea } from "./app.mts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const start = async (preferences?: Record<string, unknown>) => {
  app = await startApp({ files: { "a.txt": "hello\n" }, open: "a.txt", preferences });
  return app;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("saving writes the file and clears the unsaved mark", async () => {
  const { browser, read } = await start();
  await typeInCode(browser, "X");
  const unsaved = browser.$("button=未保存");
  await unsaved.waitForDisplayed();
  await unsaved.click();
  await eventually(browser, () => read("a.txt")?.includes("X") ?? false, "the file was not written");
  await unsaved.waitForDisplayed({ reverse: true });
});

test("auto-save after typing stops writes without a save", async () => {
  const { browser, read } = await start({ autoSave: "delay" });
  await typeInCode(browser, "X");
  await eventually(browser, () => read("a.txt")?.includes("X") ?? false, "auto-save did not write", 4_000);
  await browser.$("button=未保存").waitForDisplayed({ reverse: true });
});

test("auto-save when the focus leaves the editor", async () => {
  const { browser, read } = await start({ autoSave: "focus" });
  await typeInCode(browser, "X");
  // still in the editor: nothing written yet
  await sleep(1_500);
  assert.equal(read("a.txt"), "hello\n");
  await browser.$('button[aria-label="折叠全部"]').click();
  await eventually(browser, () => read("a.txt")?.includes("X") ?? false, "leaving the editor did not save");
});

test("auto-save never writes over a file the agent changed meanwhile", async () => {
  const { browser, read, write } = await start({ autoSave: "delay" });
  await typeInCode(browser, "X");
  write("a.txt", "agent\n");
  await browser.$("span=磁盘上已变更").waitForDisplayed({ timeout: 5_000 });
  await sleep(1_500);
  assert.equal(read("a.txt"), "agent\n");
});

test("a file changed on disk: overwrite writes the edits", async () => {
  const { browser, read, write } = await start();
  await typeInCode(browser, "X");
  write("a.txt", "agent\n");
  await browser.$("span=磁盘上已变更").waitForDisplayed({ timeout: 5_000 });
  await browser.$("button=覆盖").click();
  await eventually(browser, () => read("a.txt")?.includes("X") ?? false, "overwrite did not write");
  assert.doesNotMatch(read("a.txt") ?? "", /agent/);
  await browser.$("span=磁盘上已变更").waitForDisplayed({ reverse: true });
});

test("a file changed on disk: dropping the edits shows the disk's version", async () => {
  const { browser, read, write } = await start();
  await typeInCode(browser, "X");
  write("a.txt", "agent\n");
  await browser.$("span=磁盘上已变更").waitForDisplayed({ timeout: 5_000 });
  await browser.$("button=放弃修改").click();
  await browser.waitUntil(async () => (await browser.$(">>>[data-line='1']").getText()).includes("agent"), {
    timeout: 3_000,
    timeoutMsg: "the editor does not show the disk's version",
  });
  await browser.$("button=未保存").waitForDisplayed({ reverse: true });
  assert.equal(read("a.txt"), "agent\n");
});

test("closing a tab with edits asks first", async () => {
  const { browser, answer, asked } = await start();
  await typeInCode(browser, "X");
  const close = browser.$('[role="tab"] button[aria-label="关闭 a.txt"]');
  await answer(false);
  await close.click();
  await browser.waitUntil(async () => (await asked()).length === 1, { timeout: 3_000, timeoutMsg: "nothing asked" });
  assert.match((await asked())[0], /未保存/);
  await browser.$('[role="tab"]*=a.txt').waitForDisplayed();
  await answer(true);
  await close.click();
  await browser.$('[role="tab"]*=a.txt').waitForDisplayed({ reverse: true });
});

test("unsaved edits persist across app restart (Hot Exit)", async () => {
  const instance = await start();
  const { browser, read } = instance;
  await typeInCode(browser, "HOT");
  await browser.$("button=未保存").waitForDisplayed();
  // Wait for 500ms draft debounce + 300ms atomic state flush to reach state/drafts.json
  await sleep(1_200);
  assert.equal(read("a.txt"), "hello\n");

  const nextBrowser = await instance.restart();
  await nextBrowser.$("button=未保存").waitForDisplayed({ timeout: 30_000 });
  const line1 = nextBrowser.$(">>>[data-line='1']");
  await line1.waitForDisplayed({ timeout: 30_000 });
  await nextBrowser.waitUntil(async () => (await line1.getText()).includes("HOT"), {
    timeout: 10_000,
    timeoutMsg: "Hot Exit draft text was not restored after restart",
  });
  assert.equal(read("a.txt"), "hello\n");
});

test("unmodified file in Files view supports file-level comments without losing unsaved edits", async () => {
  const { browser } = await start();
  await typeInCode(browser, "KEEP");
  await browser.$("button=未保存").waitForDisplayed();

  await browser.$('button[aria-label="添加文件整体意见"]').click();
  await typeInTextarea(browser, 'textarea[aria-label="评论内容"]', "Need unit tests for this module");
  await browser.$("button=评论").click();

  await browser.$("p=Need unit tests for this module").waitForDisplayed();
  await browser.$("span=1 条文件整体意见").waitForDisplayed();
  // Editing state must remain intact
  await browser.$("button=未保存").waitForDisplayed();
  assert.ok((await browser.$(">>>[data-line='1']").getText()).includes("KEEP"));
  // Global TitleBar surfaces the pending comment pill
  await browser.$('button[aria-label="1 条评论"]').waitForDisplayed();
});

test("clicking mid-line or past line end enters edit mode with caret at the clicked column", async () => {
  const line = "const greeting = 'hello world';";
  app = await startApp({ files: { "click.ts": `${line}\n` }, open: "click.ts" });
  const { browser } = app;

  await browser.waitUntil(
    () =>
      browser.execute(
        () => document.querySelector(".alder-code-surface [data-line='1']")?.textContent?.includes("greeting") ?? false,
      ),
    {
      timeout: 30_000,
      timeoutMsg: "ViewportCode line 1 did not render",
    },
  );

  // Click at character offset 10 (inside `greeting`) on the read-only ViewportCode line
  const clickTarget = await browser.execute(() => {
    const lineEl = document.querySelector<HTMLElement>(".alder-code-surface [data-line='1']");
    if (!lineEl) return null;
    const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let node = walker.nextNode() as Text | null;
    while (node) {
      const len = node.data.length;
      if (seen + len >= 10) {
        const range = document.createRange();
        range.setStart(node, Math.max(0, 10 - seen));
        range.setEnd(node, Math.min(len, 10 - seen + 1));
        const r = range.getBoundingClientRect();
        const x = r.left + 1;
        const y = r.top + r.height / 2;
        const target = node.parentElement ?? lineEl;
        target.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            clientX: x,
            clientY: y,
          }),
        );
        return { x, y };
      }
      seen += len;
      node = walker.nextNode() as Text | null;
    }
    return null;
  });
  assert.ok(clickTarget, "could not locate character 10 inside line 1");

  // Wait until EditableCodeView mounts and reveals itself (ViewportCode unmounts)
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const host = document.querySelector("diffs-container");
        const editable = host?.shadowRoot?.querySelector('[contenteditable="true"]');
        return !!editable && !document.querySelector(".alder-code-surface");
      }),
    { timeout: 10_000, timeoutMsg: "EditableCodeView did not activate after click" },
  );

  // Verify the editor's native caret is inside `greeting` (columns 9..11), NOT at column 0
  const midCaretOffset = await browser.execute(() => {
    const host = document.querySelector("diffs-container");
    const shadow = host?.shadowRoot;
    const lineEl = shadow?.querySelector<HTMLElement>('[data-line="1"]');
    if (!shadow || !lineEl) return -1;
    const sel = window.getSelection();
    if (!sel) return -2;
    const getComposed = (
      sel as Selection & { getComposedRanges?: (opts: { shadowRoots: ShadowRoot[] }) => StaticRange[] }
    ).getComposedRanges;
    const range =
      typeof getComposed === "function"
        ? getComposed.call(sel, { shadowRoots: [shadow] })[0]
        : sel.rangeCount > 0
          ? sel.getRangeAt(0)
          : null;
    if (!range || !lineEl.contains(range.startContainer)) return -3;
    let chars = 0;
    const walk = (node: Node): number | null => {
      if (node === range.startContainer) {
        if (node.nodeType === Node.TEXT_NODE) return chars + range.startOffset;
        for (let i = 0; i < Math.min(range.startOffset, node.childNodes.length); i++) {
          chars += node.childNodes[i].textContent?.length ?? 0;
        }
        return chars;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        chars += node.textContent?.length ?? 0;
        return null;
      }
      for (const child of node.childNodes) {
        const hit = walk(child);
        if (hit !== null) return hit;
      }
      return null;
    };
    return walk(lineEl) ?? -4;
  });
  assert.ok(
    midCaretOffset >= 9 && midCaretOffset <= 11,
    `expected caret near clicked column 10 (9..11), got ${midCaretOffset}`,
  );

  // Now open a fresh file and click in empty trailing space past the end of line 1
  await app.close();
  app = await startApp({ files: { "end.ts": `${line}\n` }, open: "end.ts" });
  const browser2 = app.browser;

  await browser2.waitUntil(
    () =>
      browser2.execute(
        () => document.querySelector(".alder-code-surface [data-line='1']")?.textContent?.includes("greeting") ?? false,
      ),
    { timeout: 30_000, timeoutMsg: "ViewportCode line 1 did not render for end-of-line test" },
  );

  await browser2.execute(() => {
    const lineEl = document.querySelector<HTMLElement>(".alder-code-surface [data-line='1']");
    if (!lineEl) throw new Error("missing line 1");
    const r = lineEl.getBoundingClientRect();
    lineEl.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        clientX: r.right - 24,
        clientY: r.top + r.height / 2,
      }),
    );
  });

  await browser2.waitUntil(
    () =>
      browser2.execute(() => {
        const host = document.querySelector("diffs-container");
        const editable = host?.shadowRoot?.querySelector('[contenteditable="true"]');
        return !!editable && !document.querySelector(".alder-code-surface");
      }),
    { timeout: 10_000, timeoutMsg: "EditableCodeView did not activate after trailing click" },
  );

  const endCaretOffset = await browser2.execute(() => {
    const host = document.querySelector("diffs-container");
    const shadow = host?.shadowRoot;
    const lineEl = shadow?.querySelector<HTMLElement>('[data-line="1"]');
    if (!shadow || !lineEl) return -1;
    const sel = window.getSelection();
    if (!sel) return -2;
    const getComposed = (
      sel as Selection & { getComposedRanges?: (opts: { shadowRoots: ShadowRoot[] }) => StaticRange[] }
    ).getComposedRanges;
    const range =
      typeof getComposed === "function"
        ? getComposed.call(sel, { shadowRoots: [shadow] })[0]
        : sel.rangeCount > 0
          ? sel.getRangeAt(0)
          : null;
    if (!range || !lineEl.contains(range.startContainer)) return -3;
    let chars = 0;
    const walk = (node: Node): number | null => {
      if (node === range.startContainer) {
        if (node.nodeType === Node.TEXT_NODE) return chars + range.startOffset;
        for (let i = 0; i < Math.min(range.startOffset, node.childNodes.length); i++) {
          chars += node.childNodes[i].textContent?.length ?? 0;
        }
        return chars;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        chars += node.textContent?.length ?? 0;
        return null;
      }
      for (const child of node.childNodes) {
        const hit = walk(child);
        if (hit !== null) return hit;
      }
      return null;
    };
    return walk(lineEl) ?? -4;
  });
  assert.equal(endCaretOffset, line.length, `expected caret at line end (${line.length}), got ${endCaretOffset}`);
});

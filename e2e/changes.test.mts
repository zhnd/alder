// The Changes view: staged and unstaged changes in their own groups, each showing its own part of a file.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { startApp, type TestApp, typeInTextarea } from "./app.mts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The text the window shows, shadow roots (the code views) included. */
const shownText = (browser: WebdriverIO.Browser) =>
  browser.execute(() => {
    const walk = (n: Node): string =>
      (n instanceof Element && n.shadowRoot ? walk(n.shadowRoot) : "") +
      (n.nodeType === Node.TEXT_NODE ? (n.textContent ?? "") : [...n.childNodes].map(walk).join(" "));
    return walk(document.body);
  });

test("a file staged and changed again is in both groups, each with its own part", async () => {
  app = await startApp({ files: { "a.txt": "one\n" }, open: "a.txt" });
  const { browser, repo, write } = app;
  write("a.txt", "one\nstaged line\n");
  execFileSync("git", ["add", "a.txt"], { cwd: repo });
  write("a.txt", "one\nstaged line\nworktree line\n");
  write("new.txt", "untracked\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button*=暂存的改动").waitForDisplayed();
  // a.txt in both groups, new.txt (untracked) only under "改动"; each row starts with its status letter
  const rowNames = async () => (await browser.$$('button[role="option"]').map((b) => b.getText())).map((t) => t.trim());
  await browser.waitUntil(async () => (await rowNames()).length === 3, { timeoutMsg: "the rows did not show" });
  assert.deepEqual(await rowNames(), ["Ma.txt", "Ma.txt", "Unew.txt"]);

  // the staged entry: HEAD against the index, without the unstaged line
  await browser.$$('button[role="option"]')[0].click();
  await browser.$("span*=暂存区相对 HEAD").waitForDisplayed();
  await browser.waitUntil(async () => (await shownText(browser)).includes("staged line"), {
    timeoutMsg: "the staged part did not show",
  });
  assert.ok(!(await shownText(browser)).includes("worktree line"), "the staged part shows the unstaged line");

  // the unstaged entry: the index against the working tree
  await browser.$$('button[role="option"]')[1].click();
  await browser.$("span*=工作区相对暂存区").waitForDisplayed();
  await browser.waitUntil(async () => (await shownText(browser)).includes("worktree line"), {
    timeoutMsg: "the unstaged part did not show",
  });
});

test("an untracked file staged for deletion opens from the group it was picked in", async () => {
  app = await startApp({ files: { "f.txt": "kept on disk\n" }, open: "f.txt" });
  const { browser, repo } = app;
  // `git rm --cached`: a staged deletion and an untracked file at one path
  execFileSync("git", ["rm", "-q", "--cached", "f.txt"], { cwd: repo });

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button*=暂存的改动").waitForDisplayed();
  const options = () => browser.$$('button[role="option"]');
  await browser.waitUntil(async () => (await options()).length === 2, { timeoutMsg: "the rows did not show" });
  assert.deepEqual(
    (await options().map((b) => b.getText())).map((t) => t.trim()),
    ["Df.txt", "Uf.txt"],
  );
  await (await options())[1].click();
  await browser.waitUntil(async () => (await options()[1].getAttribute("aria-selected")) === "true", {
    timeoutMsg: "the untracked row was not selected",
  });
  assert.equal(await options()[0].getAttribute("aria-selected"), "false");
});

test("groups fold on their own, in the list and the tree", async () => {
  app = await startApp({ files: { "src/a.txt": "one\n", "b.txt": "one\n" }, open: "b.txt" });
  const { browser, repo, write } = app;
  write("src/a.txt", "two\n");
  execFileSync("git", ["add", "src/a.txt"], { cwd: repo });
  write("b.txt", "two\n");

  await browser.$('a[aria-label="改动"]').click();
  const staged = browser.$("button*=暂存的改动");
  await staged.waitForDisplayed();
  const names = async () => (await browser.$$('button[role="option"]').map((b) => b.getText())).map((t) => t.trim());
  await browser.waitUntil(async () => (await names()).length === 2, { timeoutMsg: "the rows did not show" });

  await staged.click();
  await browser.waitUntil(async () => (await names()).length === 1, { timeoutMsg: "the staged group did not fold" });
  assert.deepEqual(await names(), ["Mb.txt"]);
  await staged.click();

  // the tree: the staged file sits under its folder, a folder row of its own group
  await browser.$('button[aria-label="按目录树显示"]').click();
  await browser.$('button[title="src"]').waitForDisplayed();
  await browser.$('button[title="src"]').click();
  await browser.waitUntil(async () => (await names()).length === 1, { timeoutMsg: "the folder did not close" });
  assert.deepEqual(await names(), ["Mb.txt"]);
});

test("sort by recent modification orders newest files and folders first", async () => {
  app = await startApp({ files: { "alpha/old.txt": "1\n", "zeta/new.txt": "1\n" }, open: "alpha/old.txt" });
  const { browser, repo, write } = app;
  write("alpha/old.txt", "2\n");
  write("zeta/new.txt", "2\n");
  // Set deterministic mtimes: zeta/new.txt strictly newer than alpha/old.txt
  const nowSec = Math.floor(Date.now() / 1000);
  utimesSync(join(repo, "alpha/old.txt"), nowSec - 120, nowSec - 120);
  utimesSync(join(repo, "zeta/new.txt"), nowSec, nowSec);

  await browser.$('a[aria-label="改动"]').click();
  const rowNames = async () => (await browser.$$('button[role="option"]').map((b) => b.getText())).map((t) => t.trim());
  await browser.waitUntil(async () => (await rowNames()).length === 2, { timeoutMsg: "changes rows did not load" });
  // Default path sort: alpha before zeta
  assert.ok((await rowNames())[0].includes("old.txt"));

  // Toggle to recent-edit sort
  await browser.$('button[aria-label="按最近修改排序"]').click();
  await browser.waitUntil(async () => (await rowNames())[0].includes("new.txt"), {
    timeoutMsg: "recent sort did not put newer file first",
  });

  // Switch to tree view: zeta folder should also appear above alpha folder
  await browser.$('button[aria-label="按目录树显示"]').click();
  await browser.$('button[title="zeta"]').waitForDisplayed();
  const topOrder = await browser.execute(() => {
    const z = document.querySelector('button[title="zeta"]')?.getBoundingClientRect().top ?? 0;
    const a = document.querySelector('button[title="alpha"]')?.getBoundingClientRect().top ?? 0;
    return z < a;
  });
  assert.equal(topOrder, true, "zeta folder should be sorted above alpha folder in recent mode");
});

/** Trigger a native-style right-click `contextmenu` event (wdio-webdriver's `button: "right"` does not synthesize it in WKWebView). */
async function rightClick(browser: WebdriverIO.Browser, selector: string) {
  await browser.execute((sel: string) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`rightClick: missing ${sel}`);
    const r = el.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 2,
        clientX: r.left + 8,
        clientY: r.top + 8,
      }),
    );
  }, selector);
}

/** Select a Radix menuitem by visible text (`div*=...` would match outer portal wrapper divs). */
const menuItem = (browser: WebdriverIO.Browser, text: string) =>
  browser.$(`//*[@role="menuitem" and contains(., ${JSON.stringify(text)})]`);

test("folder batch review and right-click context menu work in Changes sidebar", async () => {
  app = await startApp({
    files: { "dir/a.txt": "1\n", "dir/b.txt": "1\n", "other.txt": "1\n" },
    open: "other.txt",
  });
  const { browser, write } = app;
  write("dir/a.txt", "2\n");
  write("dir/b.txt", "2\n");
  write("other.txt", "2\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$('button[aria-label="按目录树显示"]').click();
  await browser.$('button[title="dir"]').waitForDisplayed();

  // Right-click directory row to batch-mark every file in dir as reviewed
  await rightClick(browser, 'button[title="dir"]');
  const batchItem = menuItem(browser, "将此目录下 2 个文件全部标为已阅");
  await batchItem.waitForDisplayed();
  await batchItem.click();
  await browser
    .$('span[title="已审阅 2 / 3 个文件"]')
    .waitForDisplayed({ timeoutMsg: "reviewed counter did not update to 2/3" });

  // Clicking the folder's checkmark button toggles all files in dir back to unreviewed
  await browser.$('button[aria-label="取消目录 dir 下全部已审阅"]').click();
  await browser
    .$('span[title="已审阅 2 / 3 个文件"]')
    .waitForDisplayed({ reverse: true, timeoutMsg: "folder unmark did not clear reviewed counter" });

  // Right-click file row to open its source in Files view
  await rightClick(browser, 'button[role="option"][title="other.txt"]');
  const openSrc = menuItem(browser, "打开源文件");
  await openSrc.waitForDisplayed();
  await openSrc.click();
  await browser.$('[role="tab"]*=other.txt').waitForDisplayed({ timeoutMsg: "did not navigate to Files view" });
});

test("comments lifecycle: file comment, general note, copy to sent, and resolve", async () => {
  app = await startApp({ files: { "a.txt": "hello\n" }, open: "a.txt" });
  const { browser, write } = app;
  write("a.txt", "hello world\n");

  await browser.$('a[aria-label="改动"]').click();
  // Wait for the /changes view to finish transitioning (Files view also has the file-comment button)
  await browser.$("button=标为已阅").waitForDisplayed();
  await browser.$('button[aria-label="添加文件整体意见"]').waitForDisplayed();

  // Add a file-level comment on a.txt
  await browser.$('button[aria-label="添加文件整体意见"]').click();
  await typeInTextarea(browser, 'textarea[aria-label="评论内容"]', "Check edge cases");
  await browser.$('button[data-slot="button"]=评论').click();
  await browser.$("p=Check edge cases").waitForDisplayed();

  // Configure prompt format to "@引用" in Settings -> 差异 before copying
  await browser.$('button[aria-label="设置"]').click();
  await browser.$('[role="dialog"]').waitForDisplayed();
  await browser.$("button=差异").click();
  await browser.$("button=@引用").waitForDisplayed();
  await browser.$("button=@引用").click();
  await browser.$('[data-slot="dialog-close"]').click();
  await browser.$('[data-slot="dialog-content"]').waitForDisplayed({ reverse: true });

  // Open CommentsPanel and wait for Radix Popper positioning to settle on-screen
  const trigger = browser.$('button[aria-label="1 条评论"]');
  await trigger.waitForDisplayed();
  await trigger.click();
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const el = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top > 0;
      }),
    { timeout: 5_000, timeoutMsg: "CommentsPanel popover did not position on screen" },
  );
  const addGeneralBtn = browser.$("button*=全局意见");
  await addGeneralBtn.waitForDisplayed();
  await addGeneralBtn.click();
  await typeInTextarea(browser, 'textarea[aria-label="评论内容"]', "Add tests");
  await browser.$("button=添加").click();
  await browser.$("span=Add tests").waitForDisplayed();

  // Intercept clipboard writeText so headless/covered WKWebView verifies exact exported prompt
  await browser.execute(() => {
    (window as unknown as { __copied?: string }).__copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as unknown as { __copied?: string }).__copied = text;
        },
      },
    });
  });

  await browser.$("button=复制为提示词，发给 agent").click();

  // Comments move from Pending -> Sent (awaiting verification), not deleted
  const sentTrigger = browser.$('button[aria-label="2 条待验"]');
  await sentTrigger.waitForDisplayed({
    timeoutMsg: "comments did not transition to sent/awaiting verification",
  });
  const copied = await browser.execute(() => (window as unknown as { __copied?: string }).__copied ?? "");
  assert.equal(copied, "- [General]: Add tests\n- @a.txt: Check edge cases\n");

  // File comment card now displays the "待验证" badge and round 1 tag
  await browser.$("span=待验证").waitForDisplayed();
  await browser.$("span=第 1 轮").waitForDisplayed();

  // Agent edits the commented file on disk: CommentsPanel should surface "文件已改" and round grouping
  write("a.txt", "after\nagent-fix\n");

  // Open CommentsPanel (auto-selects 待验 tab), dock it into the Changes sidebar, verify round 1 + addressed signal, and resolve all
  await sentTrigger.click();
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const el = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top > 0;
      }),
    { timeout: 5_000, timeoutMsg: "Sent CommentsPanel popover did not position on screen" },
  );
  await browser.$('button[aria-label="在侧栏中打开评论"]').click();
  await browser.$('[data-slot="popover-content"]').waitForDisplayed({ reverse: true });
  await browser.$("span=文件已改").waitForDisplayed({
    timeout: 10_000,
    timeoutMsg: "agent edit on a.txt did not mark sent comment as addressed",
  });
  await browser.$("button*=全部标为已解决").click();
  await browser.$('button[aria-label="2 已解决"]').waitForDisplayed({
    timeoutMsg: "comments did not transition to resolved",
  });
  // Active file comment banner hides resolved comments from code view
  await browser.$("p=Check edge cases").waitForDisplayed({ reverse: true });
  // Switch sidebar back to changed files tab
  await browser.$('//*[@aria-label="改动侧栏视图"]//*[@role="tab" and contains(., "改动")]').click();
  await browser.$('div[role="listbox"][aria-label="改动的文件"]').waitForDisplayed();
});

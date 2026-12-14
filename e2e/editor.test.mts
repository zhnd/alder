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

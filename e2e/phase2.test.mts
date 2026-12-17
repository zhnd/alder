// Phase 2 full regression E2E coverage:
// - Rust-side search path_filter, changed_only scope, and F4 / Shift+F4 match stepping
// - Quick Open @symbol jump (right-aligned :line, caret after @, live unsaved symbols, mode switch reset)
// - Find References via Alt/Option+Click on a symbol token
// - Editable diff in Changes view (first keystroke preserved, ignores review shortcuts, fluid switch saves safely)
// - Source view Git gutter diff bars, F7 hunk navigation, and path:line clipboard copy
// - Tab shortcuts (⌘⇧T, ⌘⌥→), tab context menu (close right, close unchanged, reveal file in tree), Locate Active File

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { Key } from "webdriverio";

import { eventually, startApp, type TestApp, typeInCode, typeInInput } from "./app.mts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** Trigger a right-click `contextmenu` event (wdio-webdriver's right-click does not synthesize it in WKWebView). */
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

const menuItem = (browser: WebdriverIO.Browser, text: string) =>
  browser.$(`//*[@role="menu" and @data-state="open"]//*[@role="menuitem" and contains(., ${JSON.stringify(text)})]`);

const activeTab = (browser: WebdriverIO.Browser, name: string) =>
  browser.$(
    `//*[@aria-label="打开的文件"]//*[@role="tab" and @aria-selected="true" and contains(., ${JSON.stringify(name)})]`,
  );

test("search supports Rust-side path filtering, changed_only scope, and F4 / Shift+F4 stepping", async () => {
  app = await startApp({
    files: {
      "src/app.ts": "export const token = 'needle';\n",
      "src/app.test.ts": "export const testToken = 'needle';\n",
      "src/other.ts": "export const other = 'needle';\n",
    },
    open: "src/app.ts",
  });
  const { browser, write } = app;
  write("src/app.ts", "export const token = 'needle';\n// edited\n");

  await browser.$('a[aria-label="搜索内容"]').click();
  await typeInInput(browser, 'input[aria-label="搜索文件内容"]', "needle");
  await browser.$("span*=3 个文件").waitForDisplayed({ timeoutMsg: "expected 3 files matching needle" });

  const listHeight = () =>
    browser.execute(() => {
      const ul = document.querySelector<HTMLElement>('section[aria-label="导航"] ul');
      return ul ? Number.parseFloat(ul.style.height) : -1;
    });
  // 3 files (28px) + 3 matches (24px) = 156px
  assert.equal(await listHeight(), 156, "initial search list height should match 3 files + 3 matches");

  // Rust-side path filter: exclude test files (placeholderData had 3 files; height must shrink to 2 files + 2 matches)
  await browser.$('button[aria-label="按路径筛选文件"]').click();
  await typeInInput(browser, 'input[aria-label="按路径包含或排除文件"]', "!test");
  await browser.$("span*=2 个文件").waitForDisplayed({ timeoutMsg: "Rust path filter did not exclude test file" });
  await eventually(
    browser,
    async () => (await listHeight()) === 104,
    "filtered search list height did not update from placeholderData height",
  );

  // Collapse all -> height shrinks to 2 file headers (56px); expand all -> back to 104px
  await browser.$('button[aria-label="全部折叠"]').click();
  await eventually(
    browser,
    async () => (await listHeight()) === 56,
    "collapsing all search results did not shrink virtual list height",
  );
  await browser.$('button[aria-label="全部展开"]').click();
  await eventually(
    browser,
    async () => (await listHeight()) === 104,
    "expanding all search results did not restore virtual list height",
  );

  // F4 steps through matches across files (src/app.ts -> src/other.ts)
  await browser.keys([Key.F4]);
  await activeTab(browser, "app.ts").waitForDisplayed({ timeoutMsg: "F4 did not open app.ts" });
  await browser.keys([Key.F4]);
  await activeTab(browser, "other.ts").waitForDisplayed({ timeoutMsg: "second F4 did not step to other.ts" });
  await browser.keys([Key.Shift, Key.F4]);
  await activeTab(browser, "app.ts").waitForDisplayed({ timeoutMsg: "Shift+F4 did not step back to app.ts" });

  // Restrict to working-tree changed files only
  await browser.$('button[aria-label="仅在改动文件中搜索"]').click();
  await browser.$("span*=1 个文件").waitForDisplayed({ timeoutMsg: "changed_only did not restrict to src/app.ts" });
});

test("Quick Open @ right-aligns line numbers, keeps caret after @, reflects unsaved symbols, and jumps", async () => {
  app = await startApp({
    files: {
      "src/mod.ts": [
        "export function a() { return 1; }",
        "export function veryLongSymbolNameForAlignmentCheck() { return 2; }",
        "export function targetSymbol() { return 3; }",
      ].join("\n"),
    },
    open: "src/mod.ts",
  });
  const { browser } = app;
  await browser.$(">>>[data-line='1']").waitForDisplayed({ timeout: 30_000 });

  // Add an unsaved function on line 1 to verify @ reads live unsaved editor text
  await typeInCode(browser, "export function liveDraftFn() {}\n", 1);

  await browser.keys([Key.Command, Key.Shift, "o"]);
  const input = browser.$('input[placeholder*="符号"]');
  await input.waitForDisplayed();
  await browser
    .$("span=liveDraftFn")
    .waitForDisplayed({ timeoutMsg: "symbol list did not include unsaved liveDraftFn" });
  await browser.$("span=targetSymbol").waitForDisplayed();

  // Verify all :line labels are flush right-aligned (within 2px tolerance across short & long symbol names)
  const rights = await browser.execute(() =>
    [...document.querySelectorAll<HTMLElement>('[data-slot="command-shortcut"]')]
      .map((el) => el.getBoundingClientRect().right)
      .filter((r) => r > 0),
  );
  assert.ok(rights.length >= 4, `expected at least 4 symbol line labels, got ${rights.length}`);
  const spread = Math.max(...rights) - Math.min(...rights);
  assert.ok(spread <= 2, `symbol :line numbers are misaligned (right-edge spread = ${spread.toFixed(1)}px)`);

  // Verify caret is placed after "@" (not selecting "@") so typing filters symbols without leaving @ mode
  const sel = await browser.execute(() => {
    const el = document.querySelector<HTMLInputElement>('[data-slot="command-input"]');
    return el ? { value: el.value, start: el.selectionStart, end: el.selectionEnd } : null;
  });
  assert.deepEqual(sel, { value: "@", start: 1, end: 1 });

  await browser.$("span=targetSymbol").click();
  await browser.$("span*=第 4 行").waitForDisplayed({ timeoutMsg: "did not jump to shifted targetSymbol line 4" });
});

test("Alt+Click on a symbol opens Find References in Search view with whole-word and case-sensitive", async () => {
  app = await startApp({
    files: {
      "src/defs.ts": "export function uniqueToken() { return 1; }\n",
      "src/use.ts":
        "import { uniqueToken } from './defs';\nexport const x = uniqueToken();\nconst other = 'UNIQUEtoken';\n",
    },
    open: "src/defs.ts",
  });
  const { browser } = app;
  await browser.$(">>>[data-line='1']").waitForDisplayed({ timeout: 30_000 });

  // Wait for viewport tokenizer to highlight `uniqueToken` into a span, then Alt+Click it
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const root = document.querySelector("diffs-container")?.shadowRoot ?? document;
        const span = [...root.querySelectorAll<HTMLElement>("[data-line] span")].find(
          (s) => s.textContent?.trim() === "uniqueToken",
        );
        if (!span) return false;
        span.dispatchEvent(
          new MouseEvent("click", { bubbles: true, composed: true, cancelable: true, altKey: true, button: 0 }),
        );
        return true;
      }),
    { timeout: 10_000, timeoutMsg: "could not find highlighted uniqueToken span" },
  );

  // Should navigate to Search view with whole_word + case_sensitive and find 2 files (excluding 'UNIQUEtoken')
  await browser.$("span*=2 个文件").waitForDisplayed({ timeoutMsg: "Find References did not show 2 matching files" });
  const wholePressed = await browser.$('button[aria-label="全字匹配"]').getAttribute("aria-pressed");
  const casePressed = await browser.$('button[aria-label="区分大小写"]').getAttribute("aria-pressed");
  assert.equal(wholePressed, "true");
  assert.equal(casePressed, "true");
});

test("source view shows Git gutter diff bars, steps with F7, and copies path:line when lines selected", async () => {
  app = await startApp({
    files: {
      "src/file.ts": `${["line1", "line2", "line3", "line4", "line5", "line6"].join("\n")}\n`,
    },
    open: "src/file.ts",
  });
  const { browser, write } = app;
  write("src/file.ts", `${["line1", "line2", "line3", "line4-modified", "line5", "line6"].join("\n")}\n`);

  await browser.$(">>>[data-line='4']").waitForDisplayed({ timeout: 30_000 });

  // Wait for Git gutter diff bar (linear-gradient bar or box-shadow) to appear on line 4's gutter cell
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const root = document.querySelector("diffs-container")?.shadowRoot ?? document;
        const cell = root.querySelector<HTMLElement>('[data-column-number="4"]');
        if (!cell) return false;
        const style = getComputedStyle(cell);
        return (
          (style.backgroundImage !== "none" && style.backgroundImage.length > 0) ||
          (style.boxShadow !== "none" && style.boxShadow.length > 0)
        );
      }),
    { timeout: 10_000, timeoutMsg: "Git gutter diff bar did not render on modified line 4" },
  );

  // Press F7 to jump to and select the changed hunk (line 4), then verify path:line copy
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
  await browser.keys([Key.F7]);
  const copyBtn = browser.$('button[aria-label="复制路径与行号（src/file.ts:4）"]');
  await copyBtn.waitForDisplayed({ timeoutMsg: "F7 did not select line 4 or update copy button to path:line format" });
  await copyBtn.click();
  const copied = await browser.execute(() => (window as unknown as { __copied?: string }).__copied ?? "");
  assert.equal(copied, "src/file.ts:4");
});

test("tab shortcuts, context menu (close right / close unchanged / reveal in tree), and Locate Active File", async () => {
  app = await startApp({
    files: {
      "deep/nested/file.ts": "export const x = 1;\n",
      "mid.ts": "export const m = 2;\n",
      "tail.ts": "export const t = 3;\n",
    },
    open: "deep/nested/file.ts",
  });
  const { browser, write } = app;
  // Make mid.ts changed so "close unchanged" keeps only mid.ts
  write("mid.ts", "export const m = 20;\n");
  await browser.$('[role="tab"]*=file.ts').waitForDisplayed({ timeout: 30_000 });

  // Pin file.ts, open & pin mid.ts and tail.ts via context menu "保持打开" (synthetic doubleClick doesn't fire dblclick in WKWebView)
  await rightClick(browser, '[role="tab"][title*="deep/nested/file.ts"]');
  await menuItem(browser, "保持打开").waitForDisplayed();
  await menuItem(browser, "保持打开").click();
  await browser.$(">>>[data-item-path='mid.ts']").click();
  await browser.$('[role="tab"]*=mid.ts').waitForDisplayed();
  await rightClick(browser, '[role="tab"][title*="mid.ts"]');
  await menuItem(browser, "保持打开").waitForDisplayed();
  await menuItem(browser, "保持打开").click();
  await browser.$(">>>[data-item-path='tail.ts']").click();
  await browser.$('[role="tab"]*=tail.ts').waitForDisplayed();

  // ⌘⌥← switches from tail.ts -> mid.ts
  await browser.keys([Key.Command, Key.Alt, Key.ArrowLeft]);
  await activeTab(browser, "mid.ts").waitForDisplayed({ timeoutMsg: "Cmd+Opt+Left did not switch tab to mid.ts" });

  // Right-click mid.ts -> Close Right closes tail.ts
  await rightClick(browser, '[aria-label="打开的文件"] [role="tab"][aria-selected="true"]');
  await menuItem(browser, "关闭右侧标签").waitForDisplayed();
  await menuItem(browser, "关闭右侧标签").click();
  await browser.$('[role="tab"]*=tail.ts').waitForDisplayed({ reverse: true });

  // ⌘⇧T reopens tail.ts
  await browser.keys([Key.Command, Key.Shift, "t"]);
  await browser.$('[role="tab"]*=tail.ts').waitForDisplayed({ timeoutMsg: "Cmd+Shift+T did not reopen tail.ts" });

  // Collapse all folders in tree, then right-click file.ts tab -> Reveal in tree selects & shows deep/nested/file.ts
  await browser.$('button[aria-label="折叠全部"]').click();
  await browser.$(">>>[data-item-path='deep/nested/file.ts']").waitForDisplayed({ reverse: true });
  await rightClick(browser, '[role="tab"][title*="deep/nested/file.ts"]');
  await menuItem(browser, "在文件树中定位").waitForDisplayed();
  await menuItem(browser, "在文件树中定位").click();
  await browser
    .$(">>>[data-item-path='deep/nested/file.ts']")
    .waitForDisplayed({ timeoutMsg: "tab Reveal in Tree did not expand and reveal deep/nested/file.ts" });

  // Right-click mid.ts -> Close Unchanged closes file.ts and tail.ts, leaving only mid.ts
  await rightClick(browser, '[role="tab"][title*="mid.ts"]');
  await menuItem(browser, "关闭未改动标签").waitForDisplayed();
  await menuItem(browser, "关闭未改动标签").click();
  await browser.$('[role="tab"]*=file.ts').waitForDisplayed({ reverse: true });
  await browser.$('[role="tab"]*=tail.ts').waitForDisplayed({ reverse: true });
  await browser.$('[role="tab"]*=mid.ts').waitForDisplayed();
});

test("editable diff preserves first keystroke, ignores review shortcuts, and saves safely on fluid switch", async () => {
  app = await startApp({
    files: { "a.ts": "export const v = 1;\n", "b.ts": "export const b = 2;\n" },
    open: "a.ts",
  });
  const { browser, write, read } = app;
  write("a.ts", "export const v = 2;\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button=标为已阅").waitForDisplayed({ timeout: 30_000 });
  // Enter editable diff mode (switches out of fluid if needed)
  await browser.$('button[aria-label="在 diff 右侧直接编辑工作区文件"]').click();
  // Wait for @pierre/diffs Editor<'file-diff'> to finish prepareForEditing and attach contenteditable
  await browser.$(">>>[contenteditable='true']").waitForDisplayed({ timeout: 10_000 });
  await browser.$(">>>[data-line='1'][data-line-type='change-addition']").click();
  await browser.waitUntil(() => browser.execute(() => window.__alderFocusEditor?.(1) ?? false), {
    timeout: 10_000,
    timeoutMsg: "diff editor did not attach for focus",
  });
  // Type characters including review shortcut letters `r` and `n`
  await browser.keys("// rn");
  const unsaved = browser.$("button=未保存");
  await unsaved.waitForDisplayed({ timeoutMsg: "DiffViewer edit did not mark dirty (first keystroke clobbered?)" });
  // Confirm typing `r` inside diff editor did NOT mark the file reviewed
  await browser
    .$("button=标为已阅")
    .waitForDisplayed({ timeoutMsg: "typing `r` inside diff editor triggered review shortcut" });

  // Switching to "流式" (fluid) layout via the viewer overflow menu while dirty must auto-save
  await browser.$('button[aria-label="更多视图操作"]').click();
  const fluidItem = browser.$('//*[@role="menuitemradio" and contains(., "流式")]');
  await fluidItem.waitForDisplayed();
  await fluidItem.click();
  await eventually(
    browser,
    () => (read("a.ts") ?? "").includes("// rn"),
    "switching to fluid layout while editing diff did not save edits to disk",
  );
  await unsaved.waitForDisplayed({ reverse: true });
});

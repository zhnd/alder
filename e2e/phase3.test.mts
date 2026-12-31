// Phase 3 full E2E verification across all Tower / Fork / WebStorm benchmark upgrades:
// 1. Phase 1A: Overview change ruler, DiffViewer overflow quick actions, and Staged / Unstaged / Combined toggle
// 2. Phase 1B: Remote file links, Explorer auto-reveal toggle, Search MRU history & context menu, and switcher shortcuts
// 3. Phase 2A: Blame .git-blame-ignore-revs toggle and iterative Annotate Previous Revision stepping
// 4. Phase 2B: Sticky Lines scope headers and Source Gutter micro-diff popup with safe hunk revert
// 5. Phase 3A: Commit Graph pickaxe (-S), date presets, Jump to HEAD, multi-commit direct compare, and CompareView Direct/Swap modes
// 6. Phase 3B: Read-only Reflog, lazy Historical Commit Tree browser, and External Terminal / Sticky Lines settings

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { afterEach, test } from "node:test";

import { Key } from "webdriverio";

import { eventually, startApp, type TestApp, typeInInput } from "./app.mts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=e2e", "-c", "user.email=e2e@localhost", "-c", "commit.gpgsign=false", ...args],
    {
      cwd,
      encoding: "utf8",
    },
  ).trim();

const lineText = (browser: WebdriverIO.Browser, line = 1) =>
  browser.execute((n: number) => {
    const els = [...document.querySelectorAll<HTMLElement>(`[data-line="${n}"]`)];
    return els.map((el) => el.textContent ?? "").join("\n");
  }, line);

const shownText = (browser: WebdriverIO.Browser) =>
  browser.execute(() => {
    const walk = (n: Node): string =>
      (n instanceof Element && n.shadowRoot ? walk(n.shadowRoot) : "") +
      (n.nodeType === Node.TEXT_NODE ? (n.textContent ?? "") : [...n.childNodes].map(walk).join(""));
    return walk(document.body);
  });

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

test("Phase 1A: overview change ruler, Staged/Unstaged/Combined toggle, and DiffViewer quick actions", async () => {
  app = await startApp({ files: { "src/a.ts": "export const base = 1;\n" }, open: "src/a.ts" });
  const { browser, repo, write } = app;
  write("src/a.ts", "export const base = 1;\nexport const stagedPart = 2;\n");
  git(repo, "add", "src/a.ts");
  write("src/a.ts", "export const base = 1;\nexport const stagedPart = 2;\nexport const unstagedPart = 3;\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button*=暂存的改动").waitForDisplayed();
  await browser.$$('button[role="option"]')[0].click();

  // Staged / Unstaged / Combined toggle appears when a file has both staged and unstaged changes
  await browser.$('[aria-label="切换暂存与未暂存视角"]').waitForDisplayed();
  await browser.waitUntil(async () => (await shownText(browser)).includes("stagedPart"), {
    timeoutMsg: "staged diff did not render",
  });
  assert.ok(!(await shownText(browser)).includes("unstagedPart"), "staged view should hide unstaged line");

  // Switch to "全部" (Combined HEAD -> working tree)
  await browser.$('[aria-label="切换暂存与未暂存视角"]').$("button=全部").click();
  await browser.$("span*=工作区相对 HEAD（合并显示暂存与未暂存）").waitForDisplayed();
  await browser.waitUntil(
    async () => {
      const txt = await shownText(browser);
      return txt.includes("stagedPart") && txt.includes("unstagedPart");
    },
    { timeoutMsg: "combined view did not show both staged and unstaged lines" },
  );

  // Overview change ruler renders clickable change markers
  await browser.waitUntil(
    async () => (await browser.execute(() => document.querySelectorAll("[data-find-overview] button").length)) > 0,
    { timeoutMsg: "overview ruler did not render change markers" },
  );

  // DiffViewer overflow menu exposes inline diff granularity and copy-current-hunk actions
  await browser.$('button[aria-label="更多视图操作"]').click();
  const charOpt = browser.$('//*[@role="menuitemradio" and contains(., "按字符")]');
  await charOpt.waitForDisplayed({ timeoutMsg: "inline diff granularity option missing" });
  await charOpt.click();

  await browser.$('button[aria-label="更多视图操作"]').click();
  const copyPatch = browser.$('//*[@role="menuitem" and contains(., "复制改动块 Patch")]');
  await copyPatch.waitForDisplayed({ timeoutMsg: "copy current hunk patch action missing" });
  await copyPatch.click();
});

test("Phase 1B: remote file links, Explorer auto-reveal toggle, Search MRU history, and switcher shortcuts", async () => {
  app = await startApp({
    files: {
      "src/alpha.ts": "export const alphaNeedle = 1;\n",
      "src/beta.ts": "export const betaNeedle = 2;\n",
    },
    open: "src/alpha.ts",
  });
  const { browser, repo } = app;
  git(repo, "remote", "add", "origin", "https://github.com/org/demo.git");

  // Refresh so repo query picks up origin remote
  await browser.refresh();
  await browser.$(">>>[data-line='1']").waitForDisplayed({ timeout: 30_000 });

  // ViewerHeader overflow menu offers GitHub remote link actions
  await browser.$('button[aria-label="更多视图操作"]').click();
  await browser
    .$('//*[@role="menuitem" and contains(., "复制 GitHub 链接")]')
    .waitForDisplayed({ timeoutMsg: "remote file link item missing from ViewerHeader menu" });
  await browser.keys([Key.Escape]);

  // FileTreePane auto-reveal toggle flips aria-pressed cleanly
  const autoRevealBtn = browser.$('button[aria-label*="自动跟随打开的文件"]');
  await autoRevealBtn.waitForDisplayed();
  const beforePressed = await autoRevealBtn.getAttribute("aria-pressed");
  await autoRevealBtn.click();
  await eventually(
    browser,
    async () => (await autoRevealBtn.getAttribute("aria-pressed")) !== beforePressed,
    "auto-reveal toggle did not update aria-pressed",
  );

  // Search view records MRU query history navigated with ArrowUp / ArrowDown and opens context menu on file hit
  await browser.$('a[aria-label="搜索内容"]').click();
  await typeInInput(browser, 'input[aria-label="搜索文件内容"]', "alphaNeedle");
  await browser.$("span*=1 个文件").waitForDisplayed();
  await browser.keys([Key.Enter]);

  await typeInInput(browser, 'input[aria-label="搜索文件内容"]', "betaNeedle");
  await browser.waitUntil(async () => (await shownText(browser)).includes("beta.ts"), {
    timeoutMsg: "betaNeedle search did not match beta.ts",
  });
  await browser.keys([Key.Enter]);

  // Clear input then press ArrowUp twice to recall betaNeedle -> alphaNeedle
  await typeInInput(browser, 'input[aria-label="搜索文件内容"]', "");
  await browser.keys([Key.ArrowUp]);
  await eventually(
    browser,
    async () => (await browser.$('input[aria-label="搜索文件内容"]').getValue()) === "betaNeedle",
    "ArrowUp did not recall most recent search query",
  );
  await browser.keys([Key.ArrowUp]);
  await eventually(
    browser,
    async () => (await browser.$('input[aria-label="搜索文件内容"]').getValue()) === "alphaNeedle",
    "second ArrowUp did not recall previous search query",
  );

  // Right-click a search file hit to open shared context menu
  await browser.waitUntil(
    async () => await browser.execute(() => !!document.querySelector('[data-menu-key="src/alpha.ts"]')),
    { timeoutMsg: "alpha.ts search hit did not appear" },
  );
  await rightClick(browser, '[data-menu-key="src/alpha.ts"]');
  await browser
    .$('//*[@role="menuitem" and contains(., "查看文件历史")]')
    .waitForDisplayed({ timeoutMsg: "search file hit context menu did not open" });
  await browser.keys([Key.Escape]);

  // Global switcher shortcuts: Ctrl+Cmd+P opens ProjectPicker, Ctrl+Cmd+W opens WorktreeSwitcher
  await browser.keys([Key.Control, Key.Command, "p"]);
  await browser
    .$('input[placeholder="查找项目"]')
    .waitForDisplayed({ timeoutMsg: "Ctrl+Cmd+P did not open ProjectPicker" });
  await browser.keys([Key.Escape]);

  await browser.keys([Key.Control, Key.Command, "w"]);
  await browser
    .$('input[placeholder*="查找分支或目录"]')
    .waitForDisplayed({ timeoutMsg: "Ctrl+Cmd+W did not open WorktreeSwitcher" });
  await browser.keys([Key.Escape]);
});

test("Phase 2A: blame supports .git-blame-ignore-revs toggle and iterative previous-revision stepping", async () => {
  app = await startApp({ files: { "src/blame.ts": "export const answer = 1;\n" }, open: "src/blame.ts" });
  const { browser, repo, write } = app;
  write("src/blame.ts", "export const answer = 2;\n");
  git(repo, "commit", "-qam", "reformat answer");
  const noisySha = git(repo, "rev-parse", "HEAD");
  write(".git-blame-ignore-revs", `${noisySha}\n`);
  git(repo, "add", ".git-blame-ignore-revs");
  git(repo, "commit", "-qm", "add ignore revs");

  // Wait for live update to reflect the new committed content before opening overflow menu
  await browser.waitUntil(async () => (await lineText(browser, 1)).includes("answer = 2"), {
    timeout: 15_000,
    timeoutMsg: "updated src/blame.ts did not load",
  });

  // Turn on blame via overflow menu
  const moreBtn = browser.$('button[aria-label="更多视图操作"]');
  await moreBtn.waitForDisplayed();
  await moreBtn.click();
  const blameToggle = browser.$('//*[@role="menuitemcheckbox" and contains(., "逐行追溯")]');
  await blameToggle.waitForDisplayed();
  await blameToggle.click();
  const gutter = browser.$('aside[aria-label="逐行追溯"]');
  await gutter.waitForDisplayed({ timeoutMsg: "blame gutter did not open" });

  // With ignore-revs enabled by default, line 1 blames back to "start" (skipping "reformat answer")
  await browser.waitUntil(async () => (await gutter.getText()).includes("start"), {
    timeoutMsg: "ignore-revs did not skip the ignored formatting commit",
  });

  // Turn off .git-blame-ignore-revs -> line 1 now blames "reformat answer"
  await browser.$('button[aria-label="更多视图操作"]').click();
  const ignoreRevsItem = browser.$('//*[@role="menuitemcheckbox" and contains(., ".git-blame-ignore-revs")]');
  await ignoreRevsItem.waitForDisplayed({ timeoutMsg: "ignore-revs toggle missing from overflow menu" });
  await ignoreRevsItem.click();
  await browser.waitUntil(async () => (await gutter.getText()).includes("reformat answer"), {
    timeoutMsg: "disabling ignore-revs did not show the formatting commit",
  });

  // Right-click the blame block and step to previous revision ("追溯上一版本")
  const menuTarget = await browser.execute(
    () => document.querySelector<HTMLElement>('aside[aria-label="逐行追溯"] [data-menu-key]')?.dataset.menuKey ?? null,
  );
  assert.ok(menuTarget, "blame block data-menu-key missing");
  await rightClick(browser, `aside[aria-label="逐行追溯"] [data-menu-key="${menuTarget}"]`);
  const prevItem = browser.$('//*[@role="menuitem" and contains(., "追溯上一版本")]');
  await prevItem.waitForDisplayed({ timeoutMsg: "Annotate Previous Revision item missing" });
  await prevItem.click();

  // Breadcrumb bar appears and code switches to the previous revision's content (`answer = 1`)
  await browser.$("button=回到起点").waitForDisplayed({ timeoutMsg: "blame revision breadcrumb did not appear" });
  await browser.waitUntil(async () => (await lineText(browser, 1)).includes("answer = 1"), {
    timeoutMsg: "previous revision content did not load",
  });

  // Return to working tree
  await browser.$("button=回到起点").click();
  await browser.waitUntil(async () => (await lineText(browser, 1)).includes("answer = 2"), {
    timeoutMsg: "returning to working tree did not restore latest code",
  });
});

test("Phase 2B: Sticky Lines pins enclosing scope headers and gutter micro-diff reverts a hunk safely", async () => {
  const body = Array.from({ length: 85 }, (_, i) => `    const line_${i + 1} = ${i + 1};`).join("\n");
  const initial = [
    "export class StickyEngine {",
    "  computeTotal() {",
    body,
    "    return line_1;",
    "  }",
    "}",
    "",
  ].join("\n");
  app = await startApp({ files: { "src/engine.ts": initial }, open: "src/engine.ts" });
  const { browser, write, read } = app;

  // Modify line 3 (`line_1`) so a Git gutter diff bar appears
  const modified = initial.replace("const line_1 = 1;", "const line_1 = 999;");
  write("src/engine.ts", modified);

  await browser.$(">>>[data-line='3']").waitForDisplayed({ timeout: 30_000 });

  // Wait for the clickable Git gutter diff bar on line 3 and open the micro-diff popover
  const diffBar = browser.$('button[data-gutter-diff-line="3"]');
  await diffBar.waitForDisplayed({ timeout: 10_000, timeoutMsg: "clickable gutter diff bar did not appear" });
  await diffBar.click();

  const popover = browser.$('[role="dialog"][aria-label="改动详情"]');
  await popover.waitForDisplayed({ timeoutMsg: "gutter micro-diff popover did not open" });
  await browser.waitUntil(async () => (await popover.getText()).includes("const line_1 = 1;"), {
    timeoutMsg: "micro-diff popover did not show HEAD original line",
  });

  // Revert the hunk directly from the micro-diff popover
  await popover.$('button[aria-label="还原此处改动"]').click();
  await eventually(
    browser,
    () => read("src/engine.ts") === initial,
    "reverting hunk from micro-diff popover did not restore original file",
  );

  // Scroll deep into the file and verify Sticky Lines pins `export class StickyEngine` and `computeTotal()`
  await browser.execute(() => {
    const line = document.querySelector<HTMLElement>('[data-line="3"]');
    let el = line?.parentElement ?? null;
    while (el) {
      if (el.scrollHeight > el.clientHeight + 100 && getComputedStyle(el).overflowY !== "visible") {
        el.scrollTop = 900;
        el.dispatchEvent(new Event("scroll"));
        break;
      }
      el = el.parentElement;
    }
  });
  const stickyNav = browser.$('nav[aria-label="当前作用域"]');
  await stickyNav.waitForDisplayed({ timeoutMsg: "Sticky Lines scope header did not appear on scroll" });
  await browser.waitUntil(
    async () => {
      const txt = await stickyNav.getText();
      return txt.includes("StickyEngine") && txt.includes("computeTotal");
    },
    { timeoutMsg: "Sticky Lines did not show enclosing class and method" },
  );

  // Clicking a sticky header jumps back up to that scope line
  await stickyNav.$("button*=StickyEngine").click();
  await eventually(
    browser,
    async () =>
      await browser.execute(() => {
        const line = document.querySelector<HTMLElement>('[data-line="1"]');
        let el = line?.parentElement ?? null;
        while (el) {
          if (el.scrollHeight > el.clientHeight + 100 && getComputedStyle(el).overflowY !== "visible") {
            return el.scrollTop < 100;
          }
          el = el.parentElement;
        }
        return false;
      }),
    "clicking sticky scope header did not scroll back to top of class",
  );
});

test("Phase 3A & 3B: graph pickaxe/date search, two-commit compare, direct compare mode, reflog, and historical tree", async () => {
  app = await startApp({
    files: { "README.md": "# demo\n", "src/core.ts": "export const v = 1;\n" },
    open: "src/core.ts",
  });
  const { browser, repo, write } = app;

  write("src/core.ts", "export const v = 2;\nexport const magic_pickaxe_token = true;\n");
  git(repo, "commit", "-qam", "introduce magic token");

  write("src/core.ts", "export const v = 3;\nexport const magic_pickaxe_token = true;\n");
  git(repo, "commit", "-qam", "bump v to 3");

  // Open Git view
  await browser.$('a[aria-label="提交图与文件历史"]').click();
  await browser.$('[role="listbox"][aria-label="提交"]').waitForDisplayed();
  await browser.waitUntil(
    async () => (await browser.$$('[role="listbox"][aria-label="提交"] [role="option"]').length) >= 3,
    {
      timeoutMsg: "commit graph did not load 3 commits",
    },
  );

  // 3A-1: Quick date preset via filter popover
  await browser.$('button[aria-label="筛选条件与日期预设"]').click();
  await browser.$("button=近 7 天").click();
  await eventually(
    browser,
    async () => (await browser.$('input[aria-label="搜索提交"]').getValue()).includes('after:"7 days ago"'),
    "date preset did not populate graph search input",
  );

  // 3A-2: Pickaxe diff: search narrows graph to the single commit touching magic_pickaxe_token
  await typeInInput(browser, 'input[aria-label="搜索提交"]', "diff:magic_pickaxe_token");
  await browser.keys([Key.Enter]);
  await browser
    .$("span*=1 个匹配的提交")
    .waitForDisplayed({ timeoutMsg: "pickaxe diff: search did not match 1 commit" });
  assert.ok(
    (await browser.$('[role="listbox"][aria-label="提交"]').getText()).includes("introduce magic token"),
    "pickaxe match did not show the commit introducing magic_pickaxe_token",
  );

  // Clear search and test Jump to HEAD
  await browser.$('button[aria-label="清除搜索"]').click();
  await browser.waitUntil(
    async () => (await browser.$$('[role="listbox"][aria-label="提交"] [role="option"]').length) >= 3,
    {
      timeoutMsg: "clearing graph search did not restore all commits",
    },
  );
  await browser.$('button[aria-label="定位到 HEAD"]').click();

  // 3A-3: Cmd+Click a second commit to open inline CommitCompareDetails
  await browser.execute(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="提交"] [role="option"]')];
    rows[0]?.click();
    rows[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }));
  });
  await browser.$("span=对比两个提交").waitForDisplayed({ timeoutMsg: "multi-commit compare panel did not appear" });
  await browser.$("button=在对比视图中打开").click();

  // 3A-4: CompareView opens in Direct mode, supports switching to MergeBase and swapping base/target
  const directBtn = browser.$("button=直接对比");
  await directBtn.waitForDisplayed();
  assert.equal(await directBtn.getAttribute("aria-pressed"), "true");
  await browser.$("button=自公共祖先").click();
  await eventually(
    browser,
    async () => (await browser.$("button=自公共祖先").getAttribute("aria-pressed")) === "true",
    "CompareView did not switch to merge_base mode",
  );
  await browser.$('button[aria-label="交换基准与目标"]').click();

  // 3B-1: Switch RepoPane to Read-Only Reflog ("操作日志") and open HEAD@{0}
  await browser.$('button[aria-label="仓库内容"]').click();
  await browser.$('//*[@role="option" and contains(., "操作日志")]').click();
  await browser.$("span=HEAD@{0}").waitForDisplayed({ timeoutMsg: "Reflog did not load HEAD@{0}" });
  await browser.$("span=HEAD@{0}").click();

  // 3B-2: Inside CommitView, switch sidebar to "全部文件" (lazy historical tree) and open src/core.ts at that revision
  const allFilesTab = browser.$("button=全部文件");
  await allFilesTab.waitForDisplayed({ timeoutMsg: "CommitView All Files tab missing" });
  await allFilesTab.click();
  const tree = browser.$('ul[aria-label="该提交的完整文件树"]');
  await tree.waitForDisplayed({ timeoutMsg: "historical commit tree did not render" });
  await tree.$("button*=src").waitForDisplayed({ timeoutMsg: "src directory missing in historical commit tree" });
  await tree.$("button*=src").click();
  await tree.$("button*=core.ts").waitForDisplayed({ timeoutMsg: "lazy child src/core.ts did not load on expand" });
  await tree.$("button*=core.ts").click();

  // RevisionView opens the file read-only at that commit; Esc steps back to CommitTree with selection preserved, then closes the dialog
  await browser.waitUntil(async () => (await lineText(browser, 1)).includes("export const v = 3;"), {
    timeoutMsg: "clicking file in historical tree did not open RevisionView",
  });
  await browser.keys([Key.Escape]);
  await tree.waitForDisplayed({ timeoutMsg: "Esc from RevisionView did not return to CommitTree" });
  await browser.keys([Key.Escape]);

  // 3B-3: Settings -> Editor exposes External Terminal and Sticky Lines controls
  await browser.$('button[aria-label="设置"]').click();
  await browser.$("button=编辑器").click();
  await browser
    .$('button[aria-label="外部终端"]')
    .waitForDisplayed({ timeoutMsg: "External Terminal setting missing" });
  await browser.$("#setting-sticky-lines").waitForDisplayed({ timeoutMsg: "Sticky Lines setting missing" });
  await browser.keys([Key.Escape]);
});

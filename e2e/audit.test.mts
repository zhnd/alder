// Regression E2E tests for UI layout, modal focus/shortcut isolation,
// worktree switching, narrow-window headers, and performance invariants.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { eventually, startApp, type TestApp } from "./app.mts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

test("CommandItem renders no ghost CheckIcon on non-checkable pickers (ProjectPicker hints align flush right)", async () => {
  app = await startApp({ files: { "a.ts": "export const x = 1;\n" }, open: "a.ts" });
  const { browser } = app;
  await browser.$('button[aria-label="打开项目"]').waitForDisplayed({ timeout: 30_000 });
  await browser.$('button[aria-label="打开项目"]').click();

  await browser.$("span=输入路径…").waitForDisplayed();
  const layout = await browser.execute(() => {
    const items = [...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]')];
    const hintRightGaps = items
      .map((item) => {
        const hint = item.querySelector<HTMLElement>("span.ml-auto");
        if (!hint) return null;
        return item.getBoundingClientRect().right - hint.getBoundingClientRect().right;
      })
      .filter((n): n is number => n !== null);
    const ghostChecks = items.filter(
      (item) => item.getAttribute("data-checked") === null && item.querySelector("svg.lucide-check.opacity-0") !== null,
    ).length;
    return { hintRightGaps, ghostChecks };
  });
  assert.equal(layout.ghostChecks, 0, "non-checkable CommandItem should not render a ghost CheckIcon");
  assert.ok(layout.hintRightGaps.length > 0, "expected action hint rows in ProjectPicker");
  for (const gap of layout.hintRightGaps) {
    assert.ok(gap <= 14, `action hint is not flush right (right gap = ${gap.toFixed(1)}px)`);
  }
});

test("modal dialog captures focus and blocks background review shortcuts", async () => {
  app = await startApp({ files: { "a.ts": "export const x = 1;\n" }, open: "a.ts" });
  const { browser, write } = app;
  write("a.ts", "export const x = 2;\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button=标为已阅").waitForDisplayed({ timeout: 30_000 });

  // Open Settings dialog over Changes view
  await browser.$('button[aria-label="设置"]').click();
  await browser.$('[role="dialog"]').waitForDisplayed();

  // Focus must move inside the dialog (not stay trapped behind the backdrop)
  const focusInDialog = await browser.execute(() => {
    const dlg = document.querySelector('[role="dialog"]');
    return !!dlg && (document.activeElement === dlg || dlg.contains(document.activeElement));
  });
  assert.equal(focusInDialog, true, "focus did not move inside SettingsDialog");

  // Pressing `r` while dialog is open must NOT mark the underlying Changes file reviewed
  await browser.keys("r");
  await browser.$('[data-slot="dialog-close"]').click();
  await browser.$('[data-slot="dialog-content"]').waitForDisplayed({ reverse: true });
  await browser
    .$("button=标为已阅")
    .waitForDisplayed({ timeoutMsg: "pressing `r` inside SettingsDialog leaked to ChangeReview underneath" });

  // By contrast, a non-modal Popover (which Radix also gives role="dialog") must NOT block review shortcuts
  await browser.$('button[aria-label="备注"]').click();
  await browser.$('[data-slot="popover-content"]').waitForDisplayed();
  await browser.keys("r");
  await browser.$("button=已审阅").waitForDisplayed({ timeoutMsg: "open Popover wrongly blocked review shortcut `r`" });
});

test("DiffViewer stays editable across consecutive saves without tearing down editorRef", async () => {
  app = await startApp({ files: { "a.ts": "export const v = 1;\n" }, open: "a.ts" });
  const { browser, write, read } = app;
  write("a.ts", "export const v = 2;\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button=标为已阅").waitForDisplayed({ timeout: 30_000 });
  await browser.$('button[aria-label="在 diff 右侧直接编辑工作区文件"]').click();
  await browser.$(">>>[contenteditable='true']").waitForDisplayed({ timeout: 10_000 });
  await browser.$(">>>[data-line='1'][data-line-type='change-addition']").click();
  await browser.waitUntil(() => browser.execute(() => window.__alderFocusEditor?.(1) ?? false), { timeout: 10_000 });

  // First edit + save
  await browser.keys("// first ");
  await browser.$("button=未保存").waitForDisplayed();
  await browser.$("button=未保存").click();
  await eventually(browser, () => (read("a.ts") ?? "").includes("// first "), "first DiffViewer save failed");
  await browser.$("button=未保存").waitForDisplayed({ reverse: true });

  // Second edit + save in the SAME edit session (re-focus after clicking the Save button)
  await browser.$(">>>[data-line='1'][data-line-type='change-addition']").click();
  await browser.waitUntil(() => browser.execute(() => window.__alderFocusEditor?.(1) ?? false), { timeout: 5_000 });
  await browser.keys("// second ");
  await browser.$("button=未保存").waitForDisplayed({ timeoutMsg: "second edit after save did not mark dirty" });
  await browser.$("button=未保存").click();
  await eventually(
    browser,
    () => {
      const text = read("a.ts") ?? "";
      return text.includes("// first ") && text.includes("// second ");
    },
    "second DiffViewer save failed",
  );
});

test("ViewerHeader and GraphView headers do not horizontally overflow with long paths", async () => {
  const longPath = "packages/very-long-workspace-folder/src/components/deeply-nested-feature-name-for-overflow.ts";
  app = await startApp({ files: { [longPath]: "export const v = 1;\n" }, open: longPath });
  const { browser } = app;
  await browser.$('nav[aria-label="文件路径"]').waitForDisplayed({ timeout: 30_000 });

  const viewerOverflow = await browser.execute(() => {
    const nav = document.querySelector<HTMLElement>('nav[aria-label="文件路径"]');
    const header = nav?.parentElement?.parentElement;
    if (!header) return null;
    return header.scrollWidth - header.clientWidth;
  });
  assert.ok(viewerOverflow !== null && viewerOverflow <= 1, `ViewerHeader overflowed by ${viewerOverflow}px`);

  await browser.$('a[aria-label="提交图与文件历史"]').click();
  await browser.$('div[role="listbox"][aria-label="提交"]').waitForDisplayed({ timeout: 30_000 });
  const graphOverflow = await browser.execute(() => {
    const btn = document.querySelector<HTMLElement>(
      'button[aria-label="隐藏提交详情"], button[aria-label="显示提交详情"]',
    );
    const header = btn?.closest("div.border-b");
    if (!header) return null;
    return header.scrollWidth - header.clientWidth;
  });
  assert.ok(graphOverflow !== null && graphOverflow <= 1, `GraphView header overflowed by ${graphOverflow}px`);
});

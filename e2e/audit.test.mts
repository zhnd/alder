// Regression E2E tests for UI layout, modal focus/shortcut isolation,
// worktree switching, narrow-window headers, and performance invariants.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { startApp, type TestApp } from "./app.mts";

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
  await browser.$('[role="dialog"]').waitForDisplayed({ reverse: true });
  await browser
    .$("button=标为已阅")
    .waitForDisplayed({ timeoutMsg: "pressing `r` inside SettingsDialog leaked to ChangeReview underneath" });
});

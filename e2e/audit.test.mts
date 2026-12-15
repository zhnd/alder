// Regression E2E tests for UI layout, modal focus/shortcut isolation,
// worktree switching, narrow-window headers, and performance invariants.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { eventually, startApp, type TestApp, typeInInput } from "./app.mts";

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

test("inactive worktree tab shows lightweight background activity indicator and clears on switch", async () => {
  app = await startApp({ files: { "a.ts": "export const v = 1;\n" }, open: "a.ts" });
  const { browser, repo } = app;
  const wtParent = mkdtempSync(join(tmpdir(), "alder-e2e-wt-"));
  const wtB = join(wtParent, "agent-b");
  try {
    execFileSync("git", ["worktree", "add", "-q", "-b", "agent-b", wtB], { cwd: repo, stdio: "ignore" });
    await browser.execute(() => {
      (window as unknown as { __alderBgQuietMs?: number }).__alderBgQuietMs = 300;
    });

    // Open the linked worktree via WorktreeSwitcher so both tabs exist, then switch back to main
    await browser.$('button[aria-label="打开工作区"]').waitForDisplayed({ timeout: 30_000 });
    await browser.$('button[aria-label="打开工作区"]').click();
    await browser.$("span=agent-b").waitForDisplayed();
    await browser.$("span=agent-b").click();

    const agentTab = browser.$('[role="tablist"][aria-label="打开的工作区"] [role="tab"][title*="agent-b"]');
    await browser.waitUntil(async () => (await agentTab.getAttribute("aria-selected")) === "true", {
      timeout: 5_000,
      timeoutMsg: "agent-b tab did not become active",
    });

    // Switch back to the main worktree tab so `agent-b` becomes an inactive background tab
    const mainTab = browser.$('[role="tablist"][aria-label="打开的工作区"] [role="tab"][aria-selected="false"]');
    await mainTab.click();
    await browser.waitUntil(async () => (await agentTab.getAttribute("aria-selected")) === "false", {
      timeout: 5_000,
      timeoutMsg: "did not switch back to main worktree tab",
    });

    // Give the lightweight background watcher a moment to attach, then write in `agent-b`
    await new Promise((r) => setTimeout(r, 300));
    writeFileSync(join(wtB, "a.ts"), "export const v = 2;\n");

    // Inactive `agent-b` tab should light up with background activity (editing -> ready)
    const dot = agentTab.$('[role="status"][aria-label*="有新改动"]');
    await dot.waitForDisplayed({
      timeout: 10_000,
      timeoutMsg: "inactive worktree tab did not show background activity indicator",
    });

    // Switching to `agent-b` clears the unseen activity indicator immediately
    await agentTab.click();
    await dot.waitForDisplayed({
      reverse: true,
      timeoutMsg: "activity indicator did not clear after switching to the worktree",
    });
  } finally {
    rmSync(wtParent, { recursive: true, force: true });
  }
});

test("DiffViewer reverts a single hunk safely with conflict check and undo", async () => {
  const original = `${Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n")}\n`;
  const edited = `${Array.from({ length: 20 }, (_, i) =>
    i === 1 ? "line 2 modified" : i === 18 ? "line 19 modified" : `line ${i + 1}`,
  ).join("\n")}\n`;

  app = await startApp({ files: { "multi.txt": original }, open: "multi.txt" });
  const { browser, write, read } = app;
  write("multi.txt", edited);

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button=标为已阅").waitForDisplayed({ timeout: 30_000 });

  // Step to hunk 2 (line 19) using the next-change button twice (hunk 1 -> hunk 2)
  const nextBtn = browser.$('button[aria-label="下一处改动"]');
  await nextBtn.waitForDisplayed();
  await nextBtn.click();
  await nextBtn.click();

  // Revert hunk 2 only: line 19 goes back to original while line 2 stays modified
  const revertBtn = browser.$('button[aria-label*="还原第 2/2 处改动"]');
  await revertBtn.waitForDisplayed();
  await revertBtn.click();
  await eventually(
    browser,
    () => {
      const text = read("multi.txt") ?? "";
      return text.includes("line 2 modified") && text.includes("line 19\n") && !text.includes("line 19 modified");
    },
    "single-hunk revert did not restore only hunk 2",
  );

  // Undo from toast restores hunk 2 cleanly
  const undoBtn = browser.$("button=撤销");
  await undoBtn.waitForDisplayed({ timeout: 5_000 });
  await undoBtn.click();
  await eventually(
    browser,
    () => (read("multi.txt") ?? "").includes("line 19 modified"),
    "undo after hunk revert did not restore hunk 2",
  );
});

test("agent-turn checkpoints filter Changes to files edited since capture and diff against the checkpoint", async () => {
  app = await startApp({
    files: { "a.txt": "base-a\n", "keep.txt": "base-keep\n" },
    open: "a.txt",
  });
  const { browser, write } = app;
  // Round 1 changes: both a.txt and keep.txt modified
  write("a.txt", "round-1-a\n");
  write("keep.txt", "round-1-keep\n");

  await browser.$('a[aria-label="改动"]').click();
  await browser.$("button=标为已阅").waitForDisplayed({ timeout: 30_000 });

  // Capture a checkpoint after round 1
  await browser.$('button[aria-label="记录检查点"]').click();
  const cpBtn = browser.$("button*=检查点 #1");
  await cpBtn.waitForDisplayed({ timeout: 5_000, timeoutMsg: "checkpoint chip did not appear" });

  // Round 2: agent edits only a.txt and adds new.txt (keep.txt untouched since checkpoint)
  write("a.txt", "round-2-a\n");
  write("new.txt", "round-2-new\n");

  // Switch Changes sidebar to diff against Checkpoint #1
  await cpBtn.click();
  await browser.$("strong*=检查点 #1").waitForDisplayed({
    timeout: 5_000,
    timeoutMsg: "checkpoint banner did not appear in ChangeReview",
  });

  // Sidebar should show a.txt and new.txt, and hide keep.txt (unchanged since checkpoint)
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const text = document.body.textContent ?? "";
        return text.includes("a.txt") && text.includes("new.txt") && !text.includes("keep.txt");
      }),
    { timeout: 10_000, timeoutMsg: "checkpoint filter did not narrow files to round 2 changes only" },
  );

  // Returning to HEAD restores keep.txt
  await browser.$("button=回到相对 HEAD").click();
  await browser.waitUntil(() => browser.execute(() => (document.body.textContent ?? "").includes("keep.txt")), {
    timeout: 5_000,
    timeoutMsg: "exiting checkpoint mode did not restore full HEAD changes",
  });
});

test("Compare view supports arbitrary A..B ref ranges and single-commit diffs support review comments", async () => {
  app = await startApp({ files: { "base.txt": "base\n" }, open: "base.txt" });
  const { browser, repo, write } = app;
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "t@e",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "t@e",
      },
    });

  // Create branch feat-a with only-a.txt
  git("checkout", "-b", "feat-a");
  write("only-a.txt", "from feat-a\n");
  git("add", "only-a.txt");
  git("commit", "-m", "feat-a change");

  // Create branch feat-b from main with only-b.txt plus an uncommitted file
  git("checkout", "main");
  git("checkout", "-b", "feat-b");
  write("only-b.txt", "from feat-b\n");
  git("add", "only-b.txt");
  git("commit", "-m", "feat-b change");
  write("dirty.txt", "uncommitted\n");

  // Open Git view -> Compare tab
  await browser.$('a[aria-label="提交图与文件历史"]').click();
  await browser.$("button=对比").waitForDisplayed({ timeout: 30_000 });
  await browser.$("button=对比").click();

  // Select base = main
  await browser.$('button[aria-label="选择基准分支"]').waitForDisplayed();
  await browser.$('button[aria-label="选择基准分支"]').click();
  await typeInInput(browser, 'input[placeholder*="提交号"]', "main");
  const mainItem = browser.$('//*[@cmdk-item]//span[text()="main"]');
  await mainItem.waitForDisplayed();
  await mainItem.click();

  // Select target = feat-a (even though checked-out branch is feat-b with dirty.txt)
  await browser.$('button[aria-label="选择对比目标"]').click();
  await typeInInput(browser, 'input[placeholder*="提交号"]', "feat-a");
  const featAItem = browser.$('//*[@cmdk-item]//span[text()="feat-a"]');
  await featAItem.waitForDisplayed();
  await featAItem.click();

  // Range main..feat-a should show only-a.txt and exclude only-b.txt & dirty.txt
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const text = document.body.textContent ?? "";
        return text.includes("only-a.txt") && !text.includes("only-b.txt") && !text.includes("dirty.txt");
      }),
    { timeout: 10_000, timeoutMsg: "A..B compare range did not isolate main..feat-a" },
  );

  // Open only-a.txt from CompareView -> dialog banner shows main → feat-a
  await browser.$("span=only-a.txt").click();
  await browser.$('[role="dialog"][aria-modal="true"]').waitForDisplayed({ timeout: 10_000 });
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const dlg = document.querySelector('[role="dialog"][aria-modal="true"]');
        const text = dlg?.textContent ?? "";
        return text.includes("main") && text.includes("feat-a");
      }),
    { timeout: 5_000, timeoutMsg: "CompareFileDiff banner did not display target ref feat-a" },
  );
  await browser.$('button[aria-label="关闭对比"]').click();

  // Switch to commit graph, select feat-b commit, open only-b.txt in CommitFileDiff, and add a review comment
  await browser.$("button=提交图").click();
  await browser.$("span*=feat-b change").waitForDisplayed({ timeout: 10_000 });
  await browser.$("span*=feat-b change").click();
  await browser.$("span=only-b.txt").waitForDisplayed({ timeout: 10_000 });
  await browser.$("span=only-b.txt").click();

  const fileCommentBtn = browser.$('[role="dialog"][aria-modal="true"] button[aria-label="添加文件整体意见"]');
  await fileCommentBtn.waitForDisplayed({ timeout: 10_000 });
  await fileCommentBtn.click();
  await typeInInput(browser, 'textarea[aria-label="评论内容"]', "commit diff review feedback");
  await browser.$("button=评论").click();

  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const dlg = document.querySelector('[role="dialog"][aria-modal="true"]');
        return (dlg?.textContent ?? "").includes("commit diff review feedback");
      }),
    { timeout: 5_000, timeoutMsg: "review comment did not render inside CommitFileDiff" },
  );
});

test("user-installed local fonts load via alder:// in WKWebView while missing fonts still warn", async () => {
  // Check a real user-installed font on macOS if available (e.g. Berkeley Mono in ~/Library/Fonts)
  const hasBerkeley =
    process.platform === "darwin" &&
    execFileSync("sh", ["-c", 'ls "$HOME/Library/Fonts"/BerkeleyMono-*.otf 2>/dev/null || true']).toString().trim()
      .length > 0;

  app = await startApp({
    files: { "a.ts": "export const x = 1;\n" },
    open: "a.ts",
    preferences: {
      codeFont: hasBerkeley ? "Berkeley Mono" : "Menlo",
      uiFont: "__AlderNoSuchFontXYZ__",
    },
  });
  const { browser } = app;

  await browser.$('button[aria-label="设置"]').waitForDisplayed({ timeout: 30_000 });
  await browser.$('button[aria-label="设置"]').click();
  await browser.$('[role="dialog"]').waitForDisplayed();
  await browser.$("button=字体").click();

  // The nonexistent UI font must still report missing
  await browser
    .$("span=这台电脑上找不到这个字体，正在使用默认字体")
    .waitForDisplayed({ timeout: 5_000, timeoutMsg: "missing font warning did not appear for nonexistent uiFont" });

  // Exactly one missing warning should show (uiFont only; codeFont must be available!)
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const matches = [...document.querySelectorAll("span")].filter(
          (el) => el.textContent === "这台电脑上找不到这个字体，正在使用默认字体",
        );
        return matches.length === 1;
      }),
    { timeout: 5_000, timeoutMsg: "user-installed codeFont wrongly showed missing-font warning" },
  );

  if (hasBerkeley) {
    const loaded = await browser.execute(() =>
      [...document.fonts].some(
        (f) => f.family.replace(/^["']|["']$/g, "") === "Berkeley Mono" && f.status === "loaded",
      ),
    );
    assert.equal(loaded, true, "Berkeley Mono was not loaded into document.fonts via alder://");
  }
});

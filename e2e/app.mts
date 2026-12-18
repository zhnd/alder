// Start a test instance of the app against a fresh git repository and drive
// its window through the WebDriver server the `e2e` feature builds in.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { remote } from "webdriverio";

const ROOT = join(import.meta.dirname, "..");
/** Built by `pnpm e2e` into its own target folder, so `tauri dev`'s binary is left alone. */
const BINARY = join(ROOT, "target/e2e/debug/alder");
/** Off the dev stack's ports and the plugin's default (4445). */
const PORT = 4546;

/** The web front end's project id of a path (`projectId` in projects-store.ts). */
function projectId(path: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(path)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return (h & 0xffffffffffffn).toString(16).padStart(12, "0");
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });

export type TestApp = {
  browser: WebdriverIO.Browser;
  /** The repository's folder. */
  repo: string;
  /** Where "delete" puts files (instead of the user's trash). */
  trash: string;
  /** A file of the repository, as it is on disk now (`null`: missing). */
  read: (path: string) => string | null;
  /** Change a file of the repository, as an agent would. */
  write: (path: string, text: string) => void;
  /** Answer the next native yes / no dialogs, in order (no answer left: no). */
  answer: (...answers: boolean[]) => Promise<void>;
  /** The messages of the dialogs answered so far. */
  asked: () => Promise<string[]>;
  /** Restart the app process while keeping the same repository and data folder (Hot Exit test). */
  restart: () => Promise<WebdriverIO.Browser>;
  close: () => Promise<void>;
};

type Options = {
  /** Committed files of the repository. */
  files: Record<string, string>;
  /** The file the Files view shows. */
  open: string;
  /** Saved preferences to start with (`preferences.ts`). */
  preferences?: Record<string, unknown>;
};

/**
 * A git repository holding `files`, and the app opened on it, showing `open`
 * in the Files view. The app's saved state lives in a temporary folder, so
 * the development build's own is never touched.
 */
export async function startApp({ files, open, preferences }: Options): Promise<TestApp> {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "alder-e2e-repo-")));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  git(repo, "init", "-q");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=e2e", "-c", "user.email=e2e@localhost", "commit", "-qm", "start");

  const data = mkdtempSync(join(tmpdir(), "alder-e2e-data-"));
  const trash = join(data, "trash");
  const id = projectId(repo);
  const save = (name: string, version: number, state: unknown) =>
    writeFileSync(join(data, "state", `${name}.json`), JSON.stringify({ state, version }));
  mkdirSync(join(data, "state"));
  save("projects", 1, { paths: [repo] });
  save("project-tabs", 1, { open: [id] });
  save("session", 2, {
    lastWorktree: repo,
    lastWorktreeByProject: { [id]: repo },
    pages: {
      [repo]: {
        at: Date.now(),
        url: `/?project=${id}&worktree=${encodeURIComponent(repo)}&path=${encodeURIComponent(open)}`,
      },
    },
  });
  if (preferences) save("preferences", 1, preferences);

  const spawnApp = () =>
    spawn(BINARY, [], {
      env: { ...process.env, TAURI_WEBDRIVER_PORT: String(PORT), ALDER_E2E_DATA: data, ALDER_E2E_TRASH: trash },
      stdio: process.env.E2E_APP_LOG ? "inherit" : "ignore",
    });
  let child: ChildProcess = spawnApp();
  let browser = await connect();
  return {
    get browser() {
      return browser;
    },
    repo,
    trash,
    read: (path) => (existsSync(join(repo, path)) ? readFileSync(join(repo, path), "utf8") : null),
    write,
    answer: async (...answers) => {
      await browser.execute((a: boolean[]) => {
        window.__alderE2E = { answers: a, asked: window.__alderE2E?.asked ?? [] };
      }, answers);
    },
    asked: () => browser.execute(() => window.__alderE2E?.asked ?? []),
    restart: async () => {
      await browser.deleteSession().catch(() => {});
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill();
      await exited;
      child = spawnApp();
      browser = await connect();
      return browser;
    },
    close: async () => {
      await browser.deleteSession().catch(() => {});
      // by PID: only the instance this test started; wait for exit so port 4546 is free before the next test
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
        child.kill();
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            exited,
            new Promise<void>((resolve) => {
              killTimer = setTimeout(() => {
                if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
                resolve();
              }, 3_000);
            }),
          ]);
          if (child.exitCode === null && child.signalCode === null) await exited;
        } finally {
          clearTimeout(killTimer);
        }
      }
      rmSync(repo, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
    },
  };
}

/** The server comes up with the app: wait until it answers, then open a session. */
async function connect(): Promise<WebdriverIO.Browser> {
  const until = Date.now() + 60_000;
  for (;;) {
    const up = await fetch(`http://127.0.0.1:${PORT}/status`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) break;
    if (Date.now() > until) throw new Error(`the app's WebDriver server did not start on port ${PORT}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  const browser = await remote({
    hostname: "127.0.0.1",
    port: PORT,
    logLevel: "error",
    capabilities: { browserName: "tauri" },
  });
  // Wait for WKWebView to commit the devUrl navigation before running any execute/sync script
  // (calling evaluateJavaScript mid-navigation drops the callback and hangs for 30s).
  await browser.waitUntil(async () => (await browser.getUrl()).startsWith("http://127.0.0.1:"), {
    timeout: 15_000,
    interval: 50,
    timeoutMsg: "webview did not navigate to dev server",
  });
  return browser;
}

/** Click into the shown code and type: the editor gets text through `beforeinput`, as from the keyboard. */
export async function typeInCode(browser: WebdriverIO.Browser, text: string, line = 1) {
  const row = browser.$(`>>>[data-line='${line}']`);
  await row.waitForDisplayed({ timeout: 30_000 });
  await row.click();
  // In a hidden WKWebView window, synthetic clicks do not trigger shadow-root `selectionchange`,
  // so ask the mounted editor directly to place its caret on `line` before sending keys.
  await browser.waitUntil(() => browser.execute((n: number) => window.__alderFocusEditor?.(n) ?? true, line), {
    timeout: 5_000,
    timeoutMsg: "editor did not attach for focus",
  });
  await browser.keys(text);
}

/** Type into a React controlled textarea reliably even in a hidden WKWebView window. */
export async function typeInTextarea(browser: WebdriverIO.Browser, selector: string, text: string) {
  const box = browser.$(selector);
  await box.waitForDisplayed();
  await browser.execute(
    (sel: string, val: string) => {
      const el = document.querySelector<HTMLTextAreaElement>(sel);
      if (!el) throw new Error(`typeInTextarea: missing ${sel}`);
      el.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    selector,
    text,
  );
}

/** Type into a React controlled input or textarea reliably even in a hidden WKWebView window. */
export async function typeInInput(browser: WebdriverIO.Browser, selector: string, text: string) {
  const box = browser.$(selector);
  await box.waitForDisplayed();
  await browser.execute(
    (sel: string, val: string) => {
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
      if (!el) throw new Error(`typeInInput: missing ${sel}`);
      el.focus();
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    selector,
    text,
  );
}

/** Wait until a condition holds (the app writes and refreshes asynchronously). */
export async function eventually(
  browser: WebdriverIO.Browser,
  check: () => boolean | Promise<boolean>,
  what: string,
  timeout = 5_000,
) {
  await browser.waitUntil(check, { timeout, interval: 100, timeoutMsg: what });
}

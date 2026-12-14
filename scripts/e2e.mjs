#!/usr/bin/env node
// Build the e2e binary and run WebDriver tests against the Next.js dev server.
// Reuses http://127.0.0.1:3300 if `pnpm dev` is already running; otherwise starts
// a temporary `alder-web` dev server and stops its process group when done.

import { spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const DEV_URL = "http://127.0.0.1:3300/";

async function isUp() {
  try {
    const res = await fetch(DEV_URL, { signal: AbortSignal.timeout(1000) });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

function stopWeb(child) {
  if (!child?.pid) return;
  try {
    // Kill the whole process group (pnpm + sh + next dev) on POSIX.
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {}
  }
}

const build = spawnSync("cargo", ["build", "-p", "alder", "--features", "e2e"], {
  cwd: ROOT,
  env: { ...process.env, CARGO_TARGET_DIR: "target/e2e" },
  stdio: "inherit",
});
if (build.status !== 0) process.exit(build.status ?? 1);

let web = null;
const cleanup = () => {
  stopWeb(web);
  web = null;
};
process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(143);
});

try {
  if (!(await isUp())) {
    web = spawn("pnpm", ["--filter", "alder-web", "dev"], {
      cwd: ROOT,
      detached: true,
      stdio: process.env.E2E_WEB_LOG ? "inherit" : "ignore",
    });
    const deadline = Date.now() + 60_000;
    while (!(await isUp())) {
      if (web.exitCode !== null) {
        console.error(`alder-web dev server exited early with code ${web.exitCode}`);
        process.exit(1);
      }
      if (Date.now() > deadline) {
        console.error(`Timed out waiting for ${DEV_URL}`);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  const extra = process.argv.slice(2);
  const files =
    extra.length > 0
      ? extra
      : readdirSync(join(ROOT, "e2e"))
          .filter((f) => f.endsWith(".test.mts"))
          .sort()
          .map((f) => join("e2e", f));

  const run = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...files], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exitCode = run.status ?? 1;
} finally {
  cleanup();
}

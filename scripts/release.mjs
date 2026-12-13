// Create a Release PR branch locally: `pnpm release <patch|minor|major|X.Y.Z>`.
//
// Creates branch `release/vX.Y.Z` from a clean `main`, bumps the workspace
// version in `Cargo.toml` / `Cargo.lock`, and commits it. Pushing the branch
// and opening a PR to `main` lets CI verify and the release workflow tag,
// build, and publish on merge — never pushing directly to `main`.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { bumpWorkspaceVersion, computeNextVersion, readCurrentVersion } from "./release-version.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" }).trim();
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const spec = process.argv[2];
if (!spec) fail("usage: pnpm release <patch|minor|major|version>, e.g. pnpm release minor");
if (run("git", "status", "--porcelain")) fail("commit or stash your changes first");
if (run("git", "branch", "--show-current") !== "main") fail("start a release branch from main");

let version;
try {
  version = computeNextVersion(readCurrentVersion(), spec);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

const tag = `v${version}`;
const branch = `release/${tag}`;
if (run("git", "tag", "--list", tag)) fail(`tag ${tag} exists already`);
if (run("git", "branch", "--list", branch)) fail(`branch ${branch} exists already`);

run("git", "checkout", "-b", branch);
bumpWorkspaceVersion(version, { offline: true });

run("git", "add", "Cargo.toml", "Cargo.lock");
run("git", "commit", "-m", `Release ${tag}`, "-m", `Bump the workspace version to ${version}.`);
console.log(
  [
    `Created branch ${branch} for ${tag}. Open a Release PR with:`,
    `  git push -u origin ${branch}`,
    `  gh pr create --base main --head ${branch} --title "Release ${tag}" --label release`,
  ].join("\n"),
);

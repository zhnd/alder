// Generate release notes for a tag using GitHub's PR-based generate-notes API
// when available, falling back to non-merge commits since the previous v* tag.
// CLI: `node scripts/release-notes.mjs <tag> [--prev <prevTag>] [--target <ref>] [--summary <text>] [--out <file>]`

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

function parseArgs(argv) {
  const opts = { tag: "", prev: "", target: "HEAD", summary: "", out: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--prev") opts.prev = argv[++i] ?? "";
    else if (a === "--target") opts.target = argv[++i] ?? "HEAD";
    else if (a === "--summary") opts.summary = argv[++i] ?? "";
    else if (a === "--out") opts.out = argv[++i] ?? "";
    else if (!a.startsWith("-") && !opts.tag) opts.tag = a;
  }
  return opts;
}

function findPrevTag(currentTag) {
  const tags = git("tag", "-l", "v*", "--sort=-v:refname")
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);
  return tags.find((t) => t !== currentTag) ?? "";
}

function tryGithubNotes({ tag, prev, target }) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) return "";

  let commitish = target;
  try {
    commitish = git("rev-parse", "--verify", `${target}^{commit}`);
  } catch {
    // keep target as-is
  }

  const args = [
    "api",
    `repos/${repo}/releases/generate-notes`,
    "-f",
    `tag_name=${tag}`,
    "-f",
    `target_commitish=${commitish}`,
    "--jq",
    ".body",
  ];
  if (prev) args.push("-f", `previous_tag_name=${prev}`);

  try {
    return execFileSync("gh", args, {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, GH_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return "";
  }
}

function fallbackCommitNotes({ tag, prev, target }) {
  const range = prev ? `${prev}..${target}` : target;
  const raw = git("log", range, "--no-merges", "--format=- %s (%h)");
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^- Release v\d/.test(l));

  const sections = ["## Changes", lines.length > 0 ? lines.join("\n") : "- Initial release"];
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo && prev) {
    sections.push(`**Full Changelog**: https://github.com/${repo}/compare/${prev}...${tag}`);
  }
  return sections.join("\n\n");
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.tag) {
  console.error("usage: release-notes.mjs <tag> [--prev <prevTag>] [--target <ref>] [--summary <text>] [--out <file>]");
  process.exit(1);
}

const prev = opts.prev || findPrevTag(opts.tag);
const ghBody = tryGithubNotes({ tag: opts.tag, prev, target: opts.target });
const ghChangesOnly = ghBody.replace(/^## New Contributors[\s\S]*?(?=\n## |\n\*\*Full Changelog|\s*$)/m, "");
const hasPrEntries = /^\* /m.test(ghChangesOnly);
const body = hasPrEntries ? ghBody : fallbackCommitNotes({ tag: opts.tag, prev, target: opts.target });
const summary = opts.summary.trim();
const output = `${summary ? `${summary}\n\n${body}` : body}\n`;

if (opts.out) writeFileSync(opts.out, output);
else process.stdout.write(output);

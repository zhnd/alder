// Read, compute, and update the workspace version in `Cargo.toml` / `Cargo.lock`.
// CLI: `node scripts/release-version.mjs <patch|minor|major|X.Y.Z> [--write] [--offline]`

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST = resolve(ROOT, "Cargo.toml");
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const WORKSPACE_VERSION_RE = /(\[workspace\.package\][^[]*?\nversion = )"([^"]*)"/;

export function readCurrentVersion() {
  const text = readFileSync(MANIFEST, "utf8");
  const match = text.match(WORKSPACE_VERSION_RE);
  if (!match) throw new Error("Cargo.toml has no [workspace.package] version");
  return match[2];
}

export function computeNextVersion(current, spec) {
  const cleanSpec = (spec ?? "").trim().replace(/^v/, "");
  if (!cleanSpec) throw new Error("usage: release-version.mjs <patch|minor|major|X.Y.Z>");

  let next;
  if (cleanSpec === "patch" || cleanSpec === "minor" || cleanSpec === "major") {
    const match = current.match(SEMVER_RE);
    if (!match) throw new Error(`current version ${current} is not SemVer`);
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (cleanSpec === "major") next = `${major + 1}.0.0`;
    else if (cleanSpec === "minor") next = `${major}.${minor + 1}.0`;
    else next = `${major}.${minor}.${patch + 1}`;
  } else {
    if (!SEMVER_RE.test(cleanSpec)) {
      throw new Error(`invalid version '${spec}': expected SemVer like 0.2.0 or 0.2.0-beta.1`);
    }
    next = cleanSpec;
  }

  if (next === current) throw new Error(`Cargo.toml already says ${next}`);
  return next;
}

export function bumpWorkspaceVersion(version, { offline = false } = {}) {
  const text = readFileSync(MANIFEST, "utf8");
  const bumped = text.replace(WORKSPACE_VERSION_RE, `$1"${version}"`);
  if (bumped === text) throw new Error(`Cargo.toml already says ${version}, or has no [workspace.package] version`);
  writeFileSync(MANIFEST, bumped);
  const args = ["update", "--workspace"];
  if (offline) args.push("--offline");
  execFileSync("cargo", args, { cwd: ROOT, stdio: ["ignore", 2, 2] });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const offline = args.includes("--offline");
  const spec = args.find((a) => !a.startsWith("-"));
  try {
    const current = readCurrentVersion();
    const next = computeNextVersion(current, spec);
    if (write) bumpWorkspaceVersion(next, { offline });
    process.stdout.write(`${next}\n`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

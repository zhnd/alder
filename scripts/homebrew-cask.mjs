// Generate a Homebrew Cask (`Casks/canopy.rb`) for a Canopy release.
// CLI: `node scripts/homebrew-cask.mjs --version <semver> --sha256 <hex> [--asset <filename>] [--repo <owner/repo>] [--tap <owner/tap>] [--out <path>]`

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function parseArgs(argv) {
  const opts = {
    version: "",
    sha256: "",
    asset: "",
    repo: "zhnd/canopy",
    tap: "zhnd/tap",
    out: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--version") opts.version = (argv[++i] ?? "").trim().replace(/^v/, "");
    else if (a === "--sha256") opts.sha256 = (argv[++i] ?? "").trim().toLowerCase();
    else if (a === "--asset") opts.asset = (argv[++i] ?? "").trim();
    else if (a === "--repo") opts.repo = (argv[++i] ?? "").trim();
    else if (a === "--tap") opts.tap = (argv[++i] ?? "").trim();
    else if (a === "--out") opts.out = (argv[++i] ?? "").trim();
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (!SEMVER_RE.test(opts.version)) {
  console.error(`invalid --version '${opts.version}': expected SemVer like 0.2.0`);
  process.exit(1);
}
if (opts.sha256 !== ":no_check" && !SHA256_RE.test(opts.sha256)) {
  console.error(`invalid --sha256 '${opts.sha256}': expected 64 lowercase hex chars or :no_check`);
  process.exit(1);
}

const asset = opts.asset || `Canopy_${opts.version}_aarch64.dmg`;
const assetTemplate = asset.includes(opts.version) ? asset.replaceAll(opts.version, "#{version}") : asset;
const shaLine = opts.sha256 === ":no_check" ? "sha256 :no_check" : `sha256 "${opts.sha256}"`;

const cask = `cask "canopy" do
  version "${opts.version}"
  ${shaLine}

  url "https://github.com/${opts.repo}/releases/download/v#{version}/${assetTemplate}"
  name "Canopy"
  desc "Desktop app for git worktrees and changes made by coding agents"
  homepage "https://github.com/${opts.repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on arch: :arm64
  depends_on macos: :monterey

  app "Canopy.app"

  caveats <<~EOS
    Canopy is not notarized by Apple. If macOS blocks opening the app, run:
      xattr -dr com.apple.quarantine /Applications/Canopy.app
    Or install with --no-quarantine:
      brew install --cask --no-quarantine ${opts.tap}/canopy
  EOS

  zap trash: [
    "~/Library/Application Support/io.github.zhnd.canopy",
    "~/Library/Caches/io.github.zhnd.canopy",
    "~/Library/Logs/io.github.zhnd.canopy",
    "~/Library/Preferences/io.github.zhnd.canopy.plist",
    "~/Library/WebKit/io.github.zhnd.canopy",
  ]
end
`;

if (opts.out) {
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, cask);
} else {
  process.stdout.write(cask);
}

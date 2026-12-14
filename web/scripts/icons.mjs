// Renders the app icon from its SVG source, then has the Tauri CLI make
// every size and format the bundles need (crates/alder/icons).
// Run after changing the source: `pnpm --filter alder-web icons`.
//
// assets/icons/icon.svg is the tile with a transparent margin, as macOS
// draws app icons.

import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const web = fileURLToPath(new URL("..", import.meta.url));
const root = join(web, "..");
const size = 1024;

const scratch = await mkdtemp(join(tmpdir(), "alder-icon-"));
const png = join(scratch, "icon.png");
// rasterize at 2x the target size (the source is 512 units wide), then scale down
await sharp(join(web, "assets/icons/icon.svg"), { density: (72 * size * 2) / 512 })
  .resize(size, size)
  .png()
  .toFile(png);
execFileSync(join(root, "node_modules/.bin/tauri"), ["icon", png, "--output", join(root, "crates/alder/icons")], {
  cwd: root,
  stdio: "inherit",
});
await rm(scratch, { recursive: true });
const icons = join(root, "crates/alder/icons");
// Light variant embedded by the Rust app for runtime Dock / window icon switching.
await sharp(join(web, "assets/icons/icon-light.svg"), { density: (72 * size * 2) / 512 })
  .resize(512, 512)
  .png()
  .toFile(join(icons, "icon-light.png"));
// the CLI also makes mobile and Microsoft Store icons, which no bundle here uses
for (const name of await readdir(icons)) {
  if (
    name === "android" ||
    name === "ios" ||
    name.startsWith("Square") ||
    name === "StoreLogo.png" ||
    name === "64x64.png"
  ) {
    await rm(join(icons, name), { recursive: true });
  }
}

import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // automatic memoization: a parent re-render skips children whose props did not change
  reactCompiler: true,
  images: { unoptimized: true },
  // `next dev` appends its own rules to AGENTS.md; web/AGENTS.md points to the bundled docs instead
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Plain static files in ./out, which the Tauri app loads (crates/alder/tauri.conf.json
  // `frontendDist`); in development the app loads the dev server instead (`devUrl`).
  output: "export",
  // the app's development window opens the dev server at 127.0.0.1, which Next treats as another origin for hot reload
  allowedDevOrigins: ["127.0.0.1"],
  // no "N" badge in the corner of the development window
  devIndicators: false,
};

export default config;

import { isSupportedLanguage } from "@pierre/highlights";

/** Special file basenames (lowercased) whose language is determined by name rather than extension. */
const BASENAME_LANG: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  "cmakelists.txt": "cmake",
  justfile: "just",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  vagrantfile: "ruby",
  brewfile: "ruby",
  codeowners: "codeowners",
  ".gitignore": "ini",
  ".gitattributes": "ini",
  ".gitmodules": "ini",
  ".editorconfig": "ini",
  ".env": "dotenv",
  ".bashrc": "bash",
  ".bash_profile": "bash",
  ".zshrc": "zsh",
  ".zprofile": "zsh",
  ".profile": "sh",
  "cargo.lock": "toml",
  "flake.lock": "json",
  "package-lock.json": "json",
  "pnpm-lock.yaml": "yaml",
};

/** Common extensions whose names differ slightly from `@pierre/highlights`'s built-in alias table. */
const EXT_ALIAS: Record<string, string> = {
  mts: "typescript",
  cts: "typescript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  tsx: "tsx",
  pyi: "python",
  pyw: "python",
  rs: "rust",
  rb: "ruby",
  yml: "yaml",
  jsonc: "jsonc",
  json5: "json5",
  md: "markdown",
  mdx: "mdx",
  sh: "bash",
  zsh: "zsh",
  svg: "xml",
  plist: "xml",
  xcconfig: "ini",
  conf: "ini",
  cfg: "ini",
  lock: "toml",
  prisma: "prisma",
  proto: "protobuf",
  graphql: "graphql",
  gql: "graphql",
};

/**
 * Resolve a file path or fenced-block language hint to a language supported by
 * `@pierre/highlights`, falling back to `"plain"`.
 */
export function resolveHighlightLang(pathOrLang: string | undefined): string {
  if (!pathOrLang) return "plain";
  const raw = pathOrLang.trim();
  if (!raw) return "plain";

  // Direct language hint (e.g. fenced Markdown block `ts`, `rust`, `json`, `yml`, `mts`)
  const lower = raw.toLowerCase();
  if (!raw.includes("/") && !raw.includes(".")) {
    const direct = EXT_ALIAS[lower] ?? lower;
    if (isSupportedLanguage(direct)) return direct;
  }

  const slash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  const base = (slash >= 0 ? raw.slice(slash + 1) : raw).toLowerCase();

  const byBase = BASENAME_LANG[base];
  if (byBase && isSupportedLanguage(byBase)) return byBase;
  if (base.startsWith(".env.")) return isSupportedLanguage("dotenv") ? "dotenv" : "plain";
  if (base.startsWith("dockerfile.")) return isSupportedLanguage("dockerfile") ? "dockerfile" : "plain";

  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1);
    const mapped = EXT_ALIAS[ext] ?? ext;
    if (isSupportedLanguage(mapped)) return mapped;
  }

  return "plain";
}

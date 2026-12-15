import { EXTENSION_TO_FILE_FORMAT } from "@pierre/diffs";

/** The language highlighters know, keyed by extension and by name (`ts` and `typescript`). */
const LANGUAGE_EXTENSION = new Map<string, string>();
for (const [ext, lang] of Object.entries(EXTENSION_TO_FILE_FORMAT)) {
  LANGUAGE_EXTENSION.set(ext, ext);
  if (lang && !LANGUAGE_EXTENSION.has(lang)) LANGUAGE_EXTENSION.set(lang, ext);
}

/** A file name for a fenced block's language (`ts`, `typescript`, `shell`, …), from which the highlighter picks the grammar. */
export function codeFileName(lang: string | null): string {
  const key = (lang ?? "").toLowerCase();
  const ext = LANGUAGE_EXTENSION.get(key) ?? (key === "shell" || key === "console" ? "sh" : null);
  return ext ? `snippet.${ext}` : "snippet.txt";
}

/** Compact hash key so fenced code blocks do not pin their entire source string as an LRU map key. */
export function codeCacheKey(lang: string | null, code: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < code.length; i++) {
    const c = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `md:${lang ?? ""}:${code.length}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

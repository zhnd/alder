/**
 * Lightweight multi-language scope extractor for Sticky Lines (WebStorm / VS Code style).
 * Computes `[startLine, endLine]` (1-based inclusive) ranges once per file in O(N),
 * so scroll updates only filter a small array of scopes with zero AST/LSP overhead.
 */

export type CodeScope = {
  /** 1-based line number of the scope header. */
  startLine: number;
  /** 1-based inclusive closing line number of the scope body. */
  endLine: number;
  /** Trimmed header line displayed in the sticky bar. */
  text: string;
  /** Nesting depth (0 = top level). */
  depth: number;
};

const MAX_SCAN_LINES = 25_000;
const MAX_LINE_LEN = 1_000;
const MIN_SCOPE_SPAN = 3;

const MD_EXT = /\.(md|mdx|markdown)$/i;
const INDENT_EXT = /\.(py|pyi|ya?ml)$/i;
const RUST_EXT = /\.rs$/i;
const GO_EXT = /\.go$/i;
const CSS_EXT = /\.(css|scss|less)$/i;

const CONTROL_WORDS = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "catch",
  "try",
  "finally",
  "return",
  "match",
  "loop",
  "unsafe",
  "new",
  "typeof",
  "throw",
]);

function countIndent(line: string): number {
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line.charCodeAt(i);
    if (ch === 32) n++;
    else if (ch === 9) n += 4;
    else break;
  }
  return n;
}

/** Count net `{` / `}` delta on a line while skipping single/double/backtick strings and `//` line comments. */
function scanBraces(
  line: string,
  inBlockComment: boolean,
  isRust: boolean,
): { opens: number; closes: number; inBlockComment: boolean } {
  let opens = 0;
  let closes = 0;
  let block = inBlockComment;
  let quote = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    const next = i + 1 < line.length ? line.charCodeAt(i + 1) : 0;
    if (block) {
      if (c === 42 && next === 47) {
        block = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (c === 92) {
        i++;
      } else if (c === quote) {
        quote = 0;
      }
      continue;
    }
    if (c === 47 && next === 47) break; // //
    if (c === 47 && next === 42) {
      block = true;
      i++;
      continue;
    }
    if (c === 34 || c === 96) {
      quote = c;
      continue;
    }
    if (c === 39) {
      if (isRust) {
        // Rust lifetimes (`'a`, `'static`) are not strings; only skip char literals like `'x'` or `'\n'`
        if (next === 92 && i + 3 < line.length && line.charCodeAt(i + 3) === 39) {
          i += 3;
        } else if (i + 2 < line.length && line.charCodeAt(i + 2) === 39) {
          i += 2;
        }
        continue;
      }
      quote = c;
      continue;
    }
    if (c === 123) opens++;
    else if (c === 125) closes++;
  }
  return { opens, closes, inBlockComment: block };
}

function isBraceScopeHeader(trimmed: string, path: string): boolean {
  if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) return false;
  if (CSS_EXT.test(path)) {
    return /^[.#@a-zA-Z][\w\s.,:#>+~[\]="()-]*\{/.test(trimmed);
  }
  if (RUST_EXT.test(path)) {
    return /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:extern\s+"[^"]+"\s+)?(?:fn|struct|enum|trait|impl|mod)\b/.test(
      trimmed,
    );
  }
  if (GO_EXT.test(path)) {
    return /^(?:func\b|type\s+[A-Za-z_]\w*\s+(?:struct|interface)\b)/.test(trimmed);
  }
  // JS / TS / JSX / TSX / Java / C / C++ / Swift / C#
  if (
    /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|enum|namespace|struct|protocol|extension)\b/.test(
      trimmed,
    )
  ) {
    return true;
  }
  // Arrow function / React component assignment: `export const Foo = (...) => {`
  if (
    /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/.test(
      trimmed,
    )
  ) {
    return true;
  }
  // Class method or C-style function signature opening `{`
  const meth =
    /^(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|async\s+|virtual\s+|inline\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/.exec(
      trimmed,
    );
  if (meth && !CONTROL_WORDS.has(meth[1])) return true;
  return false;
}

/** Extract nested sticky scope ranges from source lines. */
export function extractScopes(lines: readonly string[], path: string): CodeScope[] {
  const limit = Math.min(lines.length, MAX_SCAN_LINES);
  if (limit < MIN_SCOPE_SPAN) return [];

  if (MD_EXT.test(path)) {
    const out: CodeScope[] = [];
    const stack: CodeScope[] = [];
    let inFence = false;
    for (let i = 0; i < limit; i++) {
      const l = lines[i];
      if (l.length > MAX_LINE_LEN) continue;
      if (/^\s*(`{3,}|~{3,})/.test(l)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
      if (!m) continue;
      const level = m[1].length;
      while (stack.length > 0 && stack[stack.length - 1].depth >= level) {
        const closed = stack.pop()!;
        closed.endLine = i;
        if (closed.endLine - closed.startLine >= MIN_SCOPE_SPAN) out.push(closed);
      }
      stack.push({ startLine: i + 1, endLine: limit, text: l.trim(), depth: level });
    }
    while (stack.length > 0) {
      const closed = stack.pop()!;
      closed.endLine = limit;
      if (closed.endLine - closed.startLine >= MIN_SCOPE_SPAN) out.push(closed);
    }
    return out.sort((a, b) => a.startLine - b.startLine || a.depth - b.depth);
  }

  if (INDENT_EXT.test(path)) {
    const isPy = /\.pyi?$/i.test(path);
    const out: CodeScope[] = [];
    const stack: { scope: CodeScope; indent: number }[] = [];
    for (let i = 0; i < limit; i++) {
      const raw = lines[i];
      if (raw.length > MAX_LINE_LEN) continue;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const indent = countIndent(raw);
      while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
        const closed = stack.pop()!;
        closed.scope.endLine = i;
        if (closed.scope.endLine - closed.scope.startLine >= MIN_SCOPE_SPAN) out.push(closed.scope);
      }
      const isHeader = isPy
        ? /^(?:async\s+)?(?:def|class)\s+[A-Za-z_]\w*/.test(trimmed)
        : /^[A-Za-z0-9_.-]+:\s*$/.test(trimmed);
      if (isHeader) {
        stack.push({
          scope: { startLine: i + 1, endLine: limit, text: trimmed, depth: stack.length },
          indent,
        });
      }
    }
    while (stack.length > 0) {
      const closed = stack.pop()!;
      closed.scope.endLine = limit;
      if (closed.scope.endLine - closed.scope.startLine >= MIN_SCOPE_SPAN) out.push(closed.scope);
    }
    return out.sort((a, b) => a.startLine - b.startLine || a.depth - b.depth);
  }

  // Brace-delimited languages
  const isRust = RUST_EXT.test(path);
  const out: CodeScope[] = [];
  const stack: { scope: CodeScope; bodyDepth: number }[] = [];
  let braceDepth = 0;
  let inBlockComment = false;
  let pendingHeader: { line: number; text: string; depthAtStart: number } | null = null;

  for (let i = 0; i < limit; i++) {
    const raw = lines[i];
    if (raw.length > MAX_LINE_LEN) continue;
    const trimmed = raw.trim();
    const depthBefore = braceDepth;
    const scan = scanBraces(raw, inBlockComment, isRust);
    inBlockComment = scan.inBlockComment;
    braceDepth = Math.max(0, braceDepth + scan.opens - scan.closes);

    if (isBraceScopeHeader(trimmed, path)) {
      if (scan.opens > scan.closes) {
        stack.push({
          scope: { startLine: i + 1, endLine: limit, text: trimmed, depth: stack.length },
          bodyDepth: depthBefore + 1,
        });
        pendingHeader = null;
      } else if (scan.opens === 0 && !trimmed.endsWith(";")) {
        pendingHeader = { line: i + 1, text: trimmed, depthAtStart: depthBefore };
      }
    } else if (pendingHeader) {
      if (scan.opens > scan.closes) {
        stack.push({
          scope: { startLine: pendingHeader.line, endLine: limit, text: pendingHeader.text, depth: stack.length },
          bodyDepth: pendingHeader.depthAtStart + 1,
        });
        pendingHeader = null;
      } else if (trimmed.endsWith(";") || i - pendingHeader.line > 5) {
        pendingHeader = null;
      }
    }

    while (stack.length > 0 && braceDepth < stack[stack.length - 1].bodyDepth) {
      const closed = stack.pop()!;
      closed.scope.endLine = i + 1;
      if (closed.scope.endLine - closed.scope.startLine >= MIN_SCOPE_SPAN) out.push(closed.scope);
    }
  }
  while (stack.length > 0) {
    const closed = stack.pop()!;
    closed.scope.endLine = limit;
    if (closed.scope.endLine - closed.scope.startLine >= MIN_SCOPE_SPAN) out.push(closed.scope);
  }
  return out.sort((a, b) => a.startLine - b.startLine || a.depth - b.depth);
}

/**
 * Return up to `maxLines` enclosing sticky scope headers at 1-based `topLine`,
 * ordered outermost to innermost. Only scopes whose header has scrolled past
 * `topLine` (`startLine < topLine && endLine >= topLine`) are included.
 */
export function activeScopesAtLine(scopes: readonly CodeScope[], topLine: number, maxLines = 3): CodeScope[] {
  if (scopes.length === 0 || topLine <= 1 || maxLines <= 0) return [];
  const active: CodeScope[] = [];
  for (let i = 0; i < scopes.length; i++) {
    const s = scopes[i];
    if (s.startLine >= topLine) break;
    if (s.endLine >= topLine) {
      active.push(s);
    }
  }
  if (active.length <= maxLines) return active;
  return active.slice(active.length - maxLines);
}

/** Compare two active scope arrays by startLine, text, and depth to skip redundant React state updates on scroll. */
export function sameActiveScopes(a: readonly CodeScope[], b: readonly CodeScope[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].startLine !== b[i].startLine || a[i].text !== b[i].text || a[i].depth !== b[i].depth) return false;
  }
  return true;
}

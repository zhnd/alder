/** Lightweight multi-language outline extractor for Quick Open `@` (`⌘⇧O`). */

export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "struct"
  | "trait"
  | "impl"
  | "const"
  | "method"
  | "heading";

export type FileSymbol = {
  name: string;
  kind: SymbolKind;
  /** 1-based line number. */
  line: number;
};

export const SYMBOL_BADGE: Record<SymbolKind, { label: string; short: string }> = {
  function: { label: "函数", short: "fn" },
  method: { label: "方法", short: "m" },
  class: { label: "类", short: "C" },
  interface: { label: "接口", short: "I" },
  type: { label: "类型", short: "T" },
  enum: { label: "枚举", short: "E" },
  struct: { label: "结构体", short: "S" },
  trait: { label: "Trait", short: "Tr" },
  impl: { label: "实现", short: "im" },
  const: { label: "常量", short: "v" },
  heading: { label: "标题", short: "#" },
};

const MD_EXT = /\.(md|mdx|markdown)$/i;
const RUST_EXT = /\.rs$/i;
const PY_EXT = /\.py$/i;
const GO_EXT = /\.go$/i;
const CSS_EXT = /\.(css|scss|less)$/i;

const MAX_SCAN_LINES = 25_000;
const MAX_LINE_LEN = 1_000;
const MAX_SYMBOLS = 2_000;

/** Extract navigable top-level and member symbols from a file's text. */
export function extractSymbols(content: string, path: string): FileSymbol[] {
  const lines = content.split(/\r?\n/);
  const limit = Math.min(lines.length, MAX_SCAN_LINES);
  const out: FileSymbol[] = [];

  if (MD_EXT.test(path)) {
    let inFence = false;
    for (let i = 0; i < limit && out.length < MAX_SYMBOLS; i++) {
      const l = lines[i];
      if (l.length > MAX_LINE_LEN) continue;
      if (/^\s*(`{3,}|~{3,})/.test(l)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
      if (m) out.push({ name: `${m[1]} ${m[2]}`, kind: "heading", line: i + 1 });
    }
    return out;
  }

  if (CSS_EXT.test(path)) {
    for (let i = 0; i < limit && out.length < MAX_SYMBOLS; i++) {
      const l = lines[i];
      if (l.length > MAX_LINE_LEN) continue;
      const m = /^(\s*)([.#@][\w-]+[^,{]*)\{/.exec(l);
      if (m && m[1].length <= 2) out.push({ name: m[2].trim(), kind: "type", line: i + 1 });
    }
    return out;
  }

  const isRust = RUST_EXT.test(path);
  const isPy = PY_EXT.test(path);
  const isGo = GO_EXT.test(path);

  for (let i = 0; i < limit && out.length < MAX_SYMBOLS; i++) {
    const raw = lines[i];
    if (raw.length > MAX_LINE_LEN) continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) continue;

    if (isRust) {
      const m =
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:extern\s+"[^"]+"\s+)?(fn|struct|enum|trait|type|mod|const|static)\s+([A-Za-z_]\w*)/.exec(
          trimmed,
        );
      if (m) {
        const kw = m[1];
        const kind: SymbolKind =
          kw === "fn"
            ? raw.startsWith(" ") || raw.startsWith("\t")
              ? "method"
              : "function"
            : kw === "struct"
              ? "struct"
              : kw === "enum"
                ? "enum"
                : kw === "trait"
                  ? "trait"
                  : kw === "type" || kw === "mod"
                    ? "type"
                    : "const";
        out.push({ name: m[2], kind, line: i + 1 });
        continue;
      }
      const im = /^(?:unsafe\s+)?impl(?:<[^>]*>)?\s+([^{]+)/.exec(trimmed);
      if (im) out.push({ name: `impl ${im[1].trim()}`, kind: "impl", line: i + 1 });
      continue;
    }

    if (isPy) {
      const m = /^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/.exec(trimmed);
      if (m) {
        const indented = raw.startsWith(" ") || raw.startsWith("\t");
        out.push({
          name: m[2],
          kind: m[1] === "class" ? "class" : indented ? "method" : "function",
          line: i + 1,
        });
      }
      continue;
    }

    if (isGo) {
      const fn = /^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)/.exec(trimmed);
      if (fn) {
        out.push({ name: fn[1], kind: trimmed.startsWith("func (") ? "method" : "function", line: i + 1 });
        continue;
      }
      const ty = /^type\s+([A-Za-z_]\w*)\s+(struct|interface)?/.exec(trimmed);
      if (ty) {
        out.push({
          name: ty[1],
          kind: ty[2] === "struct" ? "struct" : ty[2] === "interface" ? "interface" : "type",
          line: i + 1,
        });
      }
      continue;
    }

    // JS / TS / JSX / TSX and general C-like declarations
    const decl =
      /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/.exec(
        trimmed,
      );
    if (decl) {
      const kw = decl[1];
      const kind: SymbolKind = kw.startsWith("function")
        ? "function"
        : kw === "class"
          ? "class"
          : kw === "interface"
            ? "interface"
            : kw === "enum"
              ? "enum"
              : "type";
      out.push({ name: decl[2], kind, line: i + 1 });
      continue;
    }

    // Top-level const / let arrow functions, React components, or exported constants
    const isTopLevel = !raw.startsWith(" ") && !raw.startsWith("\t");
    if (isTopLevel) {
      const c = /^(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(.+)/.exec(trimmed);
      if (c) {
        const rhs = c[2];
        const isFn = /^(?:async\s*)?\(|^(?:async\s+)?[A-Za-z_$][\w$]*\s*=>|^memo\(|^forwardRef\(/.test(rhs);
        if (isFn || trimmed.startsWith("export ")) {
          out.push({ name: c[1], kind: isFn ? "function" : "const", line: i + 1 });
        }
      }
    } else {
      // Class method (indented)
      const meth =
        /^(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/.exec(
          trimmed,
        );
      if (meth && !CONTROL_KEYWORDS.has(meth[1])) {
        out.push({ name: meth[1], kind: "method", line: i + 1 });
      }
    }
  }
  return out;
}

const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "else", "return", "new", "typeof"]);

export type SymbolHit = {
  symbol: FileSymbol;
  positions: number[];
};

/** Filter and rank symbols by case-insensitive prefix / substring / subsequence match with highlight positions. */
export function filterSymbolsWithMatch(symbols: FileSymbol[], rawQuery: string): SymbolHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return symbols.map((symbol) => ({ symbol, positions: [] }));
  const scored: { symbol: FileSymbol; positions: number[]; score: number }[] = [];
  for (const symbol of symbols) {
    const name = symbol.name.toLowerCase();
    if (name === q) {
      scored.push({ symbol, positions: Array.from({ length: q.length }, (_, i) => i), score: 1000 });
    } else if (name.startsWith(q)) {
      scored.push({ symbol, positions: Array.from({ length: q.length }, (_, i) => i), score: 500 - name.length });
    } else {
      const idx = name.indexOf(q);
      if (idx >= 0) {
        scored.push({ symbol, positions: Array.from({ length: q.length }, (_, i) => idx + i), score: 300 - idx });
      } else {
        // Subsequence match
        const pos: number[] = [];
        let qi = 0;
        for (let i = 0; i < name.length && qi < q.length; i++) {
          if (name[i] === q[qi]) {
            pos.push(i);
            qi++;
          }
        }
        if (qi === q.length) scored.push({ symbol, positions: pos, score: 100 - name.length });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score || a.symbol.line - b.symbol.line);
  return scored.map(({ symbol, positions }) => ({ symbol, positions }));
}

/** Filter and rank symbols by case-insensitive prefix / substring / subsequence match. */
export function filterSymbols(symbols: FileSymbol[], rawQuery: string): FileSymbol[] {
  return filterSymbolsWithMatch(symbols, rawQuery).map((h) => h.symbol);
}

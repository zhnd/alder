/** Symbol outline types, badges, and client-side fuzzy ranking for Quick Open `@` (`⌘⇧O`). */

import type { OutlineSymbol, OutlineSymbolKind } from "@/api";

export type SymbolKind = OutlineSymbolKind;
export type FileSymbol = OutlineSymbol;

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

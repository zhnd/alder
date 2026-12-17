import type { SpanRange } from "@/lib/syntax";

export type FindOptions = {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type FindMatch = {
  /** 0-based index into the searchable lines array. */
  lineIndex: number;
  start: number;
  end: number;
};

export type FindResults = {
  matches: FindMatch[];
  byLine: Map<number, SpanRange[]>;
  invalidRegex: boolean;
  truncated: boolean;
};

const MAX_MATCHES = 10_000;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Search a list of lines for matches under `opts`, capped at 10,000 hits. */
export function findInLines(lines: readonly string[], opts: FindOptions): FindResults {
  const byLine = new Map<number, SpanRange[]>();
  const matches: FindMatch[] = [];
  if (!opts.query) return { matches, byLine, invalidRegex: false, truncated: false };

  let pattern = opts.regex ? opts.query : escapeRegex(opts.query);
  if (opts.wholeWord) pattern = `\\b(?:${pattern})\\b`;
  let re: RegExp;
  try {
    re = new RegExp(pattern, opts.matchCase ? "g" : "gi");
  } catch {
    return { matches, byLine, invalidRegex: true, truncated: false };
  }

  let truncated = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    re.lastIndex = 0;
    for (;;) {
      const m = re.exec(line);
      if (m === null) break;
      if (m[0].length === 0) {
        if (re.lastIndex >= line.length) break;
        re.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      matches.push({ lineIndex: i, start, end });
      let arr = byLine.get(i);
      if (!arr) {
        arr = [];
        byLine.set(i, arr);
      }
      arr.push([start, end]);
      if (matches.length >= MAX_MATCHES) {
        truncated = true;
        return { matches, byLine, invalidRegex: false, truncated };
      }
    }
  }
  return { matches, byLine, invalidRegex: false, truncated };
}

import type { SpanRange } from "@/lib/syntax";

export type SyntaxLineProps = {
  text: string;
  /** Flat `[start0, end0, tokenId0, ...]` runs from `ViewportTokenizer.getLineRuns`. */
  runs: readonly number[];
  diffMarks?: readonly SpanRange[];
  diffKind?: "addition" | "deletion";
  searchMarks?: readonly SpanRange[];
  currentSearch?: SpanRange | null;
};

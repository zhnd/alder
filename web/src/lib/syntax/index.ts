export {
  computeInlineDiff,
  MARK_DIFF,
  MARK_SEARCH,
  MARK_SEARCH_CURRENT,
  mergeTokenMarks,
  type SpanRange,
} from "./inline-diff";
export { resolveHighlightLang } from "./language";
export {
  applySyntaxPalette,
  buildSyntaxPaletteCss,
  compilePalette,
  loadSyntaxPalette,
  type ResolvedPalette,
} from "./palette";
export { MAX_TOKENIZE_LINE_LENGTH, splitCodeLines, ViewportTokenizer } from "./tokenizer";

import { codeToTokens, StreamTokenizer, type Theme, type ThemedToken, tokenNames } from "@pierre/highlights";

import { resolveHighlightLang } from "./language";

/**
 * Lines longer than this skip token spans and render as plain foreground text,
 * preventing minified mega-lines from creating tens of thousands of DOM spans.
 */
export const MAX_TOKENIZE_LINE_LENGTH = 1_000;

/**
 * Synthetic theme mapping each `@pierre/highlights` token slot (`1..74`) to a
 * unique hex marker `#000001`..`#00004a`. Combined with the shared singleton
 * Wasm highlighter (`codeToTokens`) and pooled `StreamTokenizer`, this gives us
 * theme-independent numeric token IDs while allocating ONLY ONE Wasm instance
 * for the entire application (avoiding WebKit JSC's ~10–15 MB per-instance Wasm
 * JIT overhead when switching files/diffs).
 */
const COLOR_TO_TOKEN_ID = new Map<string, number>();
const TOKEN_ID_THEME: Theme = (() => {
  const syntax: Record<string, { color: string }> = {};
  for (let id = 1; id < tokenNames.length; id++) {
    const color = `#0000${id.toString(16).padStart(2, "0")}`;
    syntax[tokenNames[id]] = { color };
    COLOR_TO_TOKEN_ID.set(color, id);
  }
  return { name: "alder-token-id", appearance: "dark", style: { syntax } };
})();

/** Maximum lines tokenized per streaming chunk so temporary `ThemedToken[]` arrays stay tiny. */
const STREAM_CHUNK_LINES = 512;

/**
 * Up to this line depth, use `@pierre/highlights`' single shared `WebAssembly.Instance`
 * (`codeToTokens`) with zero extra Wasm instantiations. Beyond this depth (scrolling deep
 * into multi-thousand-line files), stream incrementally through a single globally-exclusive
 * pooled `StreamTokenizer` so WebKit JSC never allocates >1 extra `WebAssembly.Instance`.
 */
const MAX_SHARED_LINES = 1_500;

/** Global single-owner guard guaranteeing at most one `StreamTokenizer` exists at a time. */
let activeStreamOwner: ViewportTokenizer | null = null;

function stripEol(line: string): string {
  const n = line.length;
  if (n === 0) return line;
  const last = line.charCodeAt(n - 1);
  if (last === 10) return n > 1 && line.charCodeAt(n - 2) === 13 ? line.slice(0, n - 2) : line.slice(0, n - 1);
  if (last === 13) return line.slice(0, n - 1);
  return line;
}

/**
 * Split file text into display lines without line terminators.
 * A trailing newline ends the final line without adding a phantom blank line
 * (matching `@pierre/diffs`, `git diff`, and `alder-core::linediff`).
 */
export function splitCodeLines(text: string): string[] {
  if (text === "") return [];
  const out: string[] = [];
  let start = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) {
      out.push(text.slice(start, i));
      start = i + 1;
    } else if (c === 13) {
      out.push(text.slice(start, i));
      if (i + 1 < len && text.charCodeAt(i + 1) === 10) i++;
      start = i + 1;
    }
  }
  if (start < len) out.push(text.slice(start));
  return out;
}

/**
 * Incremental viewport-only tokenizer backed by `@pierre/highlights` Wasm.
 *
 * Accepts either a raw `string` or an existing `readonly string[]` (such as
 * `FileDiffMetadata.deletionLines` / `additionLines`, avoiding full-file
 * join/re-split copies on every diff open).
 *
 * - For the initial visible viewport (up to `MAX_SHARED_LINES`), runs `codeToTokens`
 *   on `@pierre/highlights`' single shared `WebAssembly.Instance` — zero per-file
 *   Wasm instantiation overhead.
 * - When scrolling deeper into a long file, lazily streams additional chunks via
 *   a globally-exclusive pooled `StreamTokenizer`, preserving multi-line lexer state
 *   (block comments, template literals) in O(viewport) memory.
 * - Packs all decoded tokens into one contiguous flat `Uint32Array` (4 bytes per
 *   token: `(tokenId << 24) | endOffset`), immediately discarding JS token objects.
 */
export class ViewportTokenizer {
  readonly lang: string;
  readonly #rawLines: readonly string[];
  readonly #hasEol: boolean;
  #cleanLines: readonly string[] | null = null;
  readonly #initialLines: number;
  #packed = new Uint32Array(0);
  #packedLen = 0;
  #lineStarts: Int32Array;
  #lineCounts: Uint16Array;
  #tokenizedThrough = 0;
  #stream: StreamTokenizer | null = null;
  #streamAt = 0;
  #attached = false;

  constructor(codeOrLines: string | readonly string[], pathOrLang: string, initialLines = 90) {
    this.lang = resolveHighlightLang(pathOrLang);
    if (typeof codeOrLines === "string") {
      const split = splitCodeLines(codeOrLines);
      this.#rawLines = split;
      this.#cleanLines = split;
      this.#hasEol = false;
    } else {
      this.#rawLines = codeOrLines;
      this.#hasEol = true;
    }
    this.#initialLines = initialLines;
    this.#lineStarts = new Int32Array(this.#rawLines.length);
    this.#lineCounts = new Uint16Array(this.#rawLines.length);
    this.attach();
  }

  /** Lazily stripped line array (only allocated on demand, e.g. when `⌘F` searches all lines). */
  get lines(): readonly string[] {
    if (!this.#cleanLines) {
      this.#cleanLines = this.#rawLines.map(stripEol);
    }
    return this.#cleanLines;
  }

  /** Character length of a 0-based line without trailing EOL (avoids slicing when only length is needed). */
  #lineLength(lineIndex: number): number {
    if (lineIndex < 0 || lineIndex >= this.#rawLines.length) return 0;
    const raw = this.#rawLines[lineIndex];
    if (!this.#hasEol) return raw.length;
    const n = raw.length;
    if (n === 0) return 0;
    const last = raw.charCodeAt(n - 1);
    if (last === 10) return n > 1 && raw.charCodeAt(n - 2) === 13 ? n - 2 : n - 1;
    if (last === 13) return n - 1;
    return n;
  }
  /** Display text (without trailing EOL) for a single 0-based line index. */
  getLine(lineIndex: number): string {
    if (lineIndex < 0 || lineIndex >= this.#rawLines.length) return "";
    const raw = this.#rawLines[lineIndex];
    return this.#hasEol ? stripEol(raw) : raw;
  }

  /** Ensure initial viewport lines are tokenized (idempotent; safe under React StrictMode). */
  attach(): void {
    if (this.#attached) return;
    this.#attached = true;
    if (this.lang === "plain" || this.#rawLines.length === 0 || this.#initialLines <= 0) return;
    if (this.#tokenizedThrough === 0) {
      const end = Math.min(this.#rawLines.length, this.#initialLines);
      this.#tokenizeInitial(end);
    }
  }

  get isAttached(): boolean {
    return this.#attached;
  }

  get lineCount(): number {
    return this.#rawLines.length;
  }

  /** Advance tokenization synchronously through `endLine` (exclusive). */
  ensureRange(endLine: number): void {
    if (!this.#attached || this.lang === "plain" || this.#rawLines.length === 0) return;
    const target = Math.min(this.#rawLines.length, Math.max(0, endLine));
    if (target <= this.#tokenizedThrough) return;

    // Fast path: reuse @pierre/highlights' single shared Wasm instance (zero new WebAssembly.Instance).
    // Grow geometrically when advancing on scroll so scrolling 1,500 lines calls codeToTokens at most ~4 times.
    if (!this.#stream && target <= MAX_SHARED_LINES) {
      const nextEnd =
        this.#tokenizedThrough === 0
          ? target
          : Math.min(this.#rawLines.length, MAX_SHARED_LINES, Math.max(target, this.#tokenizedThrough * 2));
      this.#packedLen = 0;
      this.#tokenizedThrough = 0;
      this.#tokenizeInitial(nextEnd);
      return;
    }

    // Stream incrementally in bounded chunks through one globally-exclusive pooled StreamTokenizer
    if (!this.#stream) {
      if (activeStreamOwner && activeStreamOwner !== this) {
        activeStreamOwner.#releaseStream();
      }
      this.#stream = new StreamTokenizer({
        lang: this.lang,
        theme: TOKEN_ID_THEME,
        tokenizeMaxLineLength: MAX_TOKENIZE_LINE_LENGTH,
      });
      activeStreamOwner = this;
      this.#streamAt = 0;
      this.#packedLen = 0;
      this.#tokenizedThrough = 0;
    }

    while (this.#streamAt < target) {
      const chunkEnd = Math.min(target, this.#streamAt + STREAM_CHUNK_LINES);
      const chunk = `${this.#joinRange(this.#streamAt, chunkEnd)}\n`;
      const tokenLines = this.#stream.pushCode(chunk);
      this.#appendTokenLines(this.#streamAt, tokenLines, chunkEnd - this.#streamAt);
      this.#streamAt = chunkEnd;
      this.#tokenizedThrough = chunkEnd;
    }

    // Return the pooled Wasm instance immediately once the whole file is tokenized
    if (this.#streamAt >= this.#rawLines.length && this.#stream) {
      this.#releaseStream();
    }
  }

  #joinRange(start: number, end: number): string {
    const parts = new Array<string>(end - start);
    for (let i = start; i < end; i++) {
      const raw = this.#rawLines[i];
      parts[i - start] = this.#hasEol ? stripEol(raw) : raw;
    }
    return parts.join("\n");
  }

  #tokenizeInitial(endLine: number): void {
    const chunk = this.#joinRange(0, endLine);
    const { tokens } = codeToTokens(chunk, {
      lang: this.lang,
      theme: TOKEN_ID_THEME,
      tokenizeMaxLineLength: MAX_TOKENIZE_LINE_LENGTH,
    });
    this.#appendTokenLines(0, tokens, endLine);
    this.#tokenizedThrough = endLine;
  }

  #appendTokenLines(startLine: number, tokenLines: readonly ThemedToken[][], expectedCount: number): void {
    // Pre-grow packed Uint32Array in one shot for this batch
    let needed = this.#packedLen;
    const count = Math.min(expectedCount, tokenLines.length);
    for (let i = 0; i < count; i++) needed += tokenLines[i].length;
    if (needed > this.#packed.length) {
      let cap = Math.max(256, this.#packed.length);
      while (cap < needed) cap *= 2;
      const next = new Uint32Array(cap);
      next.set(this.#packed.subarray(0, this.#packedLen));
      this.#packed = next;
    }

    let write = this.#packedLen;
    for (let i = 0; i < expectedCount; i++) {
      const lineIdx = startLine + i;
      const lineLen = this.#lineLength(lineIdx);
      this.#lineStarts[lineIdx] = write;
      const toks = i < tokenLines.length ? tokenLines[i] : undefined;
      if (!toks || toks.length === 0 || lineLen > MAX_TOKENIZE_LINE_LENGTH) {
        this.#lineCounts[lineIdx] = 0;
        continue;
      }
      let pos = 0;
      let written = 0;
      for (let t = 0; t < toks.length; t++) {
        const tok = toks[t];
        const end = Math.min(lineLen, pos + tok.content.length);
        if (end > pos) {
          const id = tok.color ? (COLOR_TO_TOKEN_ID.get(tok.color) ?? 0) : 0;
          this.#packed[write++] = ((id & 0xff) << 24) | (end & 0xffffff);
          pos = end;
          written++;
        }
      }
      this.#lineCounts[lineIdx] = written;
    }
    this.#packedLen = write;
  }

  /**
   * Flat `[start0, end0, tokenId0, start1, end1, tokenId1, ...]` UTF-16 token runs
   * for 0-based `lineIndex`. Only called for lines currently inside the viewport.
   */
  getLineRuns(lineIndex: number): number[] {
    if (lineIndex < 0 || lineIndex >= this.#rawLines.length) return [];
    const textLen = this.#lineLength(lineIndex);
    if (textLen === 0) return [];
    if (this.lang === "plain" || textLen > MAX_TOKENIZE_LINE_LENGTH) {
      return [0, textLen, 0];
    }
    if (lineIndex >= this.#tokenizedThrough) {
      this.ensureRange(lineIndex + 40);
    }
    const count = this.#lineCounts[lineIndex];
    if (count === 0) return [0, textLen, 0];

    const start = this.#lineStarts[lineIndex];
    const out: number[] = [];
    let pos = 0;
    for (let i = 0; i < count; i++) {
      const word = this.#packed[start + i];
      const end = Math.min(textLen, word & 0xffffff);
      const tokenId = word >>> 24;
      if (end > pos) {
        out.push(pos, end, tokenId);
        pos = end;
      }
    }
    if (pos < textLen) out.push(pos, textLen, 0);
    return out;
  }

  #releaseStream(): void {
    if (!this.#stream) return;
    this.#stream.dispose();
    this.#stream = null;
    this.#streamAt = 0;
    if (activeStreamOwner === this) activeStreamOwner = null;
  }

  /** Release any active streaming Wasm instance immediately back to the pool. */
  dispose(): void {
    this.#attached = false;
    this.#releaseStream();
  }
}

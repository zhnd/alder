import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CODE_DARK_THEMES, CODE_LIGHT_THEMES } from "../code-themes";
import {
  buildSyntaxPaletteCss,
  computeInlineDiff,
  loadSyntaxPalette,
  MARK_DIFF,
  MARK_SEARCH,
  MARK_SEARCH_CURRENT,
  mergeTokenMarks,
  resolveHighlightLang,
  splitCodeLines,
  ViewportTokenizer,
} from "./index";

describe("syntax engine (flat tokens + viewport highlighting)", () => {
  it("resolves languages from file paths, special basenames, and fenced hints", () => {
    assert.equal(resolveHighlightLang("src/components/App.tsx"), "tsx");
    assert.equal(resolveHighlightLang("crates/alder/src/main.rs"), "rust");
    assert.equal(resolveHighlightLang("Dockerfile.prod"), "dockerfile");
    assert.equal(resolveHighlightLang(".env.local"), "dotenv");
    assert.equal(resolveHighlightLang("ts"), "ts");
    assert.equal(resolveHighlightLang("unknown.xyz123"), "plain");
  });

  it("splits code lines without phantom trailing lines", () => {
    assert.deepEqual(splitCodeLines(""), []);
    assert.deepEqual(splitCodeLines("a\nb\n"), ["a", "b"]);
    assert.deepEqual(splitCodeLines("a\r\nb"), ["a", "b"]);
  });

  it("tokenizes only requested viewport lines into flat [start, end, tokenId] runs", () => {
    const code = Array.from(
      { length: 400 },
      (_, i) => `export const value_${i}: number = ${i * 2}; // comment ${i}`,
    ).join("\n");
    const tok = new ViewportTokenizer(code, "src/demo.ts", 20);
    try {
      assert.equal(tok.lineCount, 400);
      const runs0 = tok.getLineRuns(0);
      assert.equal(runs0.length % 3, 0);
      assert.ok(runs0.length >= 9, "expected multiple syntax tokens on line 0");
      assert.equal(runs0[0], 0);
      assert.equal(runs0[runs0.length - 2], tok.lines[0].length);
      assert.ok(
        runs0.some((_, i) => i % 3 === 2 && runs0[i] > 0),
        "expected non-zero token ids",
      );

      // Jumping to line 350 lazily flushes through 350+
      const runs350 = tok.getLineRuns(350);
      assert.equal(runs350[0], 0);
      assert.equal(runs350[runs350.length - 2], tok.lines[350].length);
      assert.ok(runs350.some((_, i) => i % 3 === 2 && runs350[i] > 0));
    } finally {
      tok.dispose();
    }
  });

  it("keeps two concurrent diff tokenizers streaming past line 800 without evicting each other", () => {
    const oldLines = Array.from({ length: 950 }, (_, i) => `const oldVal_${i}: number = ${i};`);
    const newLines = Array.from({ length: 950 }, (_, i) => `export const newVal_${i}: number = ${i + 1};`);
    const oldTok = new ViewportTokenizer(oldLines, "src/large.ts", 0);
    const newTok = new ViewportTokenizer(newLines, "src/large.ts", 0);
    try {
      // Interleave streaming past the 800-line shared threshold (mirrors Split/Fluid diff scroll)
      for (const line of [100, 450, 820, 880, 920]) {
        oldTok.ensureRange(line);
        newTok.ensureRange(line);
        const rOld = oldTok.getLineRuns(line);
        const rNew = newTok.getLineRuns(line);
        assert.ok(rOld.length >= 6, `old line ${line} should be tokenized`);
        assert.ok(rNew.length >= 6, `new line ${line} should be tokenized`);
        assert.equal(rOld[rOld.length - 2], oldLines[line].length);
        assert.equal(rNew[rNew.length - 2], newLines[line].length);
      }
      // Verify earlier tokenized lines remain cached (no ping-pong reset)
      assert.ok(oldTok.getLineRuns(820).length >= 6);
      assert.ok(newTok.getLineRuns(820).length >= 6);
    } finally {
      oldTok.dispose();
      newTok.dispose();
    }
  });

  it("loads and compiles CSS palettes for all 23 built-in themes with distinct semantic colors", async () => {
    // Core token slot indices: keyword(17), type(55), function(14), constant(6), string(44), comment(4), number(24)
    const coreSlotIds = [17, 55, 14, 6, 44, 4, 24];
    for (const t of [...CODE_LIGHT_THEMES, ...CODE_DARK_THEMES]) {
      const palette = await loadSyntaxPalette(t.id);
      assert.equal(palette.id, t.id);
      assert.equal(palette.appearance, t.appearance);
      assert.equal(palette.slots.length, 75);
      const colored = palette.slots.filter((s) => !!s.color).length;
      assert.ok(colored > 15, `${t.id}: expected >15 colored token slots, got ${colored}`);

      // Verify core semantic roles resolve to distinct hues rather than collapsing onto one color
      const distinctCore = new Set(coreSlotIds.map((idx) => palette.slots[idx]?.color ?? palette.fg));
      assert.ok(
        distinctCore.size >= 4,
        `${t.id}: expected >=4 distinct colors across core semantic slots, got ${distinctCore.size}`,
      );
    }

    const light = await loadSyntaxPalette("vscode-light-modern");
    const dark = await loadSyntaxPalette("vscode-dark-modern");
    assert.equal(light.bg, "#ffffff");
    assert.equal(light.fg, "#3b3b3b");
    assert.equal(dark.bg, "#1f1f1f");
    assert.equal(dark.fg, "#cccccc");

    const css = buildSyntaxPaletteCss(light, dark);
    assert.ok(css.includes(":root{--hl-fg:#3b3b3b;--hl-bg:#ffffff}"));
    assert.ok(css.includes(":root.dark{--hl-fg:#cccccc;--hl-bg:#1f1f1f}"));
    assert.ok(css.includes('[data-syntax-mode="light"] .hl-t'));
    assert.ok(css.includes('[data-syntax-mode="dark"] .hl-t'));
  });

  it("computes word and char inline diffs and intersects them with token runs", () => {
    const { oldRanges, newRanges } = computeInlineDiff("const count = 10;", "const total = 20;", "word");
    assert.deepEqual(oldRanges, [
      [6, 11],
      [14, 16],
    ]);
    assert.deepEqual(newRanges, [
      [6, 11],
      [14, 16],
    ]);

    const merged = mergeTokenMarks([0, 5, 17, 5, 11, 58, 11, 17, 0], [[6, 11]], [[0, 5]], [0, 5]);
    // [0,5] has tokenId 17 + search + current; [5,6] has tokenId 58 + 0; [6,11] has tokenId 58 + diff; [11,17] has 0
    assert.deepEqual(merged, [
      0,
      5,
      17,
      MARK_SEARCH | MARK_SEARCH_CURRENT,
      5,
      6,
      58,
      0,
      6,
      11,
      58,
      MARK_DIFF,
      11,
      17,
      0,
      0,
    ]);
  });
});

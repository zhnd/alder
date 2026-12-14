import assert from "node:assert/strict";
import test from "node:test";

import { revertBlock } from "./libs";

test("revertBlock reverts a single modification, addition, deletion, or EOF newline without touching other blocks", () => {
  const oldText = "l1\nl2\nl3\nl4\nl5\n";
  const newText = "l1\nL2\nl3\nl4\nL5\n";
  // Revert only block 2 (line 5: index 4..5)
  assert.equal(revertBlock(oldText, newText, [4, 5, 4, 5]), "l1\nL2\nl3\nl4\nl5\n");
  // Revert only block 1 (line 2: index 1..2)
  assert.equal(revertBlock(oldText, newText, [1, 2, 1, 2]), "l1\nl2\nl3\nl4\nL5\n");

  // Pure addition removed cleanly
  assert.equal(revertBlock("a\nb\n", "a\nextra\nb\n", [1, 1, 1, 2]), "a\nb\n");
  // Pure deletion restored cleanly
  assert.equal(revertBlock("a\ngone\nb\n", "a\nb\n", [1, 2, 1, 1]), "a\ngone\nb\n");
  // Missing trailing newline preserved accurately
  assert.equal(revertBlock("a\nb", "a\nb\nc\n", [1, 2, 1, 3]), "a\nb");
});

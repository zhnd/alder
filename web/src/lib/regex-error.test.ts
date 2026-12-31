import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { localizeRegexError } from "./regex-error";

describe("localizeRegexError", () => {
  it("localizes Rust grep-regex multi-line errors cleanly", () => {
    const rustUnclosedBracket = "invalid pattern: regex parse error:\n    [\n    ^\nerror: unclosed character class";
    assert.equal(localizeRegexError(rustUnclosedBracket), "缺少右方括号 ]");

    const rustUnclosedParen = "regex parse error:\n    (\n    ^\nerror: unclosed group";
    assert.equal(localizeRegexError(rustUnclosedParen), "缺少右括号 )");

    const rustNothingToRepeat = "regex parse error:\n    *\n    ^\nerror: repetition operator missing expression";
    assert.equal(localizeRegexError(rustNothingToRepeat), "量词（* / + / ?）前缺少匹配内容");

    const rustLookaround =
      "regex parse error:\nerror: look-around, including look-ahead and look-behind, is not supported";
    assert.equal(localizeRegexError(rustLookaround), "全局搜索暂不支持前瞻/后顾断言或反向引用");
  });

  it("localizes JS/WebKit RegExp SyntaxErrors cleanly", () => {
    assert.equal(
      localizeRegexError("Invalid regular expression: /[/u: Unterminated character class"),
      "缺少右方括号 ]",
    );
    assert.equal(localizeRegexError("Invalid regular expression: missing )"), "缺少右括号 )");
    assert.equal(localizeRegexError("Invalid regular expression: /)/u: Unmatched ')'"), "多余的右括号 )");
    assert.equal(
      localizeRegexError("Invalid regular expression: /*/u: Nothing to repeat"),
      "量词（* / + / ?）前缺少匹配内容",
    );
    assert.equal(
      localizeRegexError("Invalid regular expression: /\\/u: \\ at end of pattern"),
      "末尾存在未完成的转义符 \\",
    );
  });
});

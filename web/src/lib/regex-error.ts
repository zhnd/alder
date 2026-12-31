/**
 * Translates raw Rust `grep-regex` and JavaScript/WebKit `RegExp` syntax error
 * messages into short, actionable Chinese guidance (e.g. `[` -> `缺少右方括号 ]`).
 */
export function localizeRegexError(raw: string): string {
  // Pull out the core reason line if Rust grep-regex formatted a multi-line caret block
  const errLine = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith("error:"));
  const core = (errLine ? errLine.slice("error:".length).trim() : raw).replace(/\s+/g, " ").trim();
  const lower = core.toLowerCase();

  if (/unclosed character class|unterminated character class|missing \]/i.test(lower)) {
    return "缺少右方括号 ]";
  }
  if (/unclosed group|unterminated group|missing \)/i.test(lower)) {
    return "缺少右括号 )";
  }
  if (/unopened group|unmatched '\)'|unmatched \)/i.test(lower)) {
    return "多余的右括号 )";
  }
  if (/repetition operator missing expression|nothing to repeat/i.test(lower)) {
    return "量词（* / + / ?）前缺少匹配内容";
  }
  if (/unclosed counted repetition|incomplete quantifier/i.test(lower)) {
    return "量词大括号未闭合，缺少 }";
  }
  if (
    /repetition quantifier expects a valid decimal|invalid quantifier|numbers out of order in \{\}|counted repetition.*out of order|range is out of order/i.test(
      lower,
    )
  ) {
    return "量词范围无效（如 {n,m} 需满足 n ≤ m）";
  }
  if (/character class range.*out of order|range out of order in character class/i.test(lower)) {
    return "字符类范围顺序无效（如应写 a-z 而非 z-a）";
  }
  if (/dangling escape|\\ at end of pattern|escape.*end of|incomplete escape/i.test(lower)) {
    return "末尾存在未完成的转义符 \\";
  }
  if (/unrecognized escape|invalid escape|unknown escape/i.test(lower)) {
    return "存在无效的转义序列";
  }
  if (/look-around|lookaround|backreference/i.test(lower)) {
    return "全局搜索暂不支持前瞻/后顾断言或反向引用";
  }
  if (/invalid unicode|unknown unicode|invalid property/i.test(lower)) {
    return "无效的 Unicode 属性名称";
  }
  if (/exceeds size limit|too big/i.test(lower)) {
    return "正则表达式过于复杂，超出长度限制";
  }
  return core ? `正则表达式语法有误：${core}` : "正则表达式语法有误";
}

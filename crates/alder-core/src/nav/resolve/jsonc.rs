//! UTF-8-safe JSONC comment and trailing-comma stripper for `tsconfig.json` / `jsconfig.json`.

/// Strip `//` line comments, `/* ... */` block comments, and trailing commas
/// before `}` / `]` outside string literals while preserving all UTF-8 characters.
pub fn strip_jsonc(input: &str) -> String {
    let no_comments = strip_comments(input);
    strip_trailing_commas(&no_comments)
}

fn strip_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.char_indices().peekable();
    let mut in_str = false;

    while let Some((_, ch)) = chars.next() {
        if in_str {
            out.push(ch);
            if ch == '\\' {
                if let Some((_, esc)) = chars.next() {
                    out.push(esc);
                }
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        if ch == '"' {
            in_str = true;
            out.push('"');
            continue;
        }
        if ch == '/' {
            match chars.peek().map(|&(_, c)| c) {
                Some('/') => {
                    chars.next();
                    for (_, c) in chars.by_ref() {
                        if c == '\n' {
                            out.push('\n');
                            break;
                        }
                    }
                    continue;
                }
                Some('*') => {
                    chars.next();
                    while let Some((_, c)) = chars.next() {
                        if c == '*' && chars.peek().map(|&(_, n)| n) == Some('/') {
                            chars.next();
                            break;
                        }
                    }
                    continue;
                }
                _ => {}
            }
        }
        out.push(ch);
    }
    out
}

fn strip_trailing_commas(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.char_indices().peekable();
    let mut in_str = false;

    while let Some((idx, ch)) = chars.next() {
        if in_str {
            out.push(ch);
            if ch == '\\' {
                if let Some((_, esc)) = chars.next() {
                    out.push(esc);
                }
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        if ch == '"' {
            in_str = true;
            out.push('"');
            continue;
        }
        if ch == ',' {
            let rest = &input[idx + 1..];
            if rest.trim_start().starts_with(['}', ']']) {
                continue;
            }
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_utf8_and_urls_inside_strings_while_stripping_comments_and_commas() {
        let raw = r#"{
          // 中文注释
          "url": "https://example.com/*keep*/",
          "path": "./中文目录/测试/*", /* block comment */
          "items": [1, 2, ],
        }"#;
        let cleaned = strip_jsonc(raw);
        let v: serde_json::Value = serde_json::from_str(&cleaned).expect("valid JSON");
        assert_eq!(v["url"], "https://example.com/*keep*/");
        assert_eq!(v["path"], "./中文目录/测试/*");
        assert_eq!(v["items"], serde_json::json!([1, 2]));
    }
}

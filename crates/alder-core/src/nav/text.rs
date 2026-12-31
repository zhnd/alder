//! UTF-16/byte coordinate conversion, line clipping, and lexical token helpers.

use tree_sitter::Node;

const MAX_LINE_CHARS: usize = 300;

/// Compute byte offset of each 0-based line start in `source`.
pub fn line_starts(source: &str) -> Vec<usize> {
    let mut starts = vec![0usize];
    for (i, b) in source.bytes().enumerate() {
        if b == b'\n' {
            starts.push(i + 1);
        }
    }
    starts
}

/// Convert 1-based line and 0-based UTF-16 column into a byte offset inside `source`.
pub fn line_col_utf16_to_byte(
    source: &str,
    starts: &[usize],
    line_1based: u64,
    col_utf16: u32,
) -> Option<usize> {
    let idx = line_1based.checked_sub(1)? as usize;
    let start = *starts.get(idx)?;
    let end = starts
        .get(idx + 1)
        .copied()
        .unwrap_or(source.len())
        .min(source.len());
    let line = source[start..end].trim_end_matches(['\r', '\n']);
    let mut units = 0u32;
    for (off, ch) in line.char_indices() {
        if units >= col_utf16 {
            return Some(start + off);
        }
        units += ch.len_utf16() as u32;
    }
    Some(start + line.len())
}

/// Convert a byte offset into `(1-based line, 0-based UTF-16 column)`.
pub fn byte_to_line_col_utf16(source: &str, starts: &[usize], byte: usize) -> (u64, u32) {
    let clamped = byte.min(source.len());
    let line_idx = match starts.binary_search(&clamped) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };
    let line_start = starts[line_idx];
    let mut end = clamped;
    while end > line_start && !source.is_char_boundary(end) {
        end -= 1;
    }
    let col = source[line_start..end].encode_utf16().count() as u32;
    (line_idx as u64 + 1, col)
}

/// Extract a display-safe line snippet (clipped at `MAX_LINE_CHARS` Unicode scalar values).
pub fn clipped_line_text(source: &str, starts: &[usize], line_1based: u64) -> String {
    let Some(idx) = line_1based.checked_sub(1).map(|i| i as usize) else {
        return String::new();
    };
    let Some(&start) = starts.get(idx) else {
        return String::new();
    };
    let end = starts
        .get(idx + 1)
        .copied()
        .unwrap_or(source.len())
        .min(source.len());
    let line = source[start..end].trim_end_matches(['\r', '\n']);
    if line.len() <= MAX_LINE_CHARS {
        return line.to_owned();
    }
    if let Some((byte_idx, _)) = line.char_indices().nth(MAX_LINE_CHARS) {
        format!("{}…", &line[..byte_idx])
    } else {
        line.to_owned()
    }
}

pub fn node_text<'a>(node: Node<'_>, source: &'a str) -> &'a str {
    source.get(node.start_byte()..node.end_byte()).unwrap_or("")
}

pub fn unquote(s: &str) -> String {
    let t = s.trim();
    if t.len() >= 2
        && ((t.starts_with('"') && t.ends_with('"'))
            || (t.starts_with('\'') && t.ends_with('\''))
            || (t.starts_with('`') && t.ends_with('`'))
            || (t.starts_with('<') && t.ends_with('>')))
    {
        t[1..t.len() - 1].to_owned()
    } else {
        t.to_owned()
    }
}

pub fn is_identifier(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    s.len() > 1
        && (first.is_ascii_alphabetic() || first == '_' || first == '$')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

pub fn is_identifier_like(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "identifier"
            | "type_identifier"
            | "property_identifier"
            | "shorthand_property_identifier"
            | "shorthand_property_identifier_pattern"
            | "private_property_identifier"
            | "field_identifier"
            | "shorthand_field_identifier"
            | "namespace_identifier"
            | "package_identifier"
            | "statement_identifier"
            | "constant"
            | "jsx_identifier"
    )
}

pub fn is_comment_node(mut node: Node<'_>) -> bool {
    loop {
        if node.kind().contains("comment") {
            return true;
        }
        match node.parent() {
            Some(p) => node = p,
            None => return false,
        }
    }
}

pub fn is_string_literal_kind(kind: &str) -> bool {
    matches!(
        kind,
        "string"
            | "string_literal"
            | "interpreted_string_literal"
            | "raw_string_literal"
            | "template_string"
            | "char_literal"
            | "character_literal"
            | "system_lib_string"
    )
}

pub fn is_string_or_path_node(node: Node<'_>) -> bool {
    let k = node.kind();
    is_string_literal_kind(k)
        || matches!(
            k,
            "string_fragment"
                | "string_content"
                | "interpreted_string_literal_content"
                | "raw_string_literal_content"
        )
}

pub fn is_keyword_token(s: &str) -> bool {
    matches!(
        s,
        "if" | "else"
            | "for"
            | "while"
            | "do"
            | "switch"
            | "case"
            | "break"
            | "continue"
            | "return"
            | "try"
            | "catch"
            | "finally"
            | "throw"
            | "new"
            | "typeof"
            | "void"
            | "delete"
            | "in"
            | "of"
            | "instanceof"
            | "true"
            | "false"
            | "null"
            | "undefined"
            | "None"
            | "True"
            | "False"
            | "nil"
            | "self"
            | "Self"
            | "this"
            | "super"
            | "crate"
            | "pub"
            | "fn"
            | "let"
            | "mut"
            | "const"
            | "var"
            | "function"
            | "class"
            | "interface"
            | "type"
            | "enum"
            | "struct"
            | "trait"
            | "impl"
            | "mod"
            | "use"
            | "import"
            | "export"
            | "from"
            | "as"
            | "async"
            | "await"
            | "def"
            | "func"
            | "package"
            | "match"
            | "loop"
            | "where"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_and_byte_conversions_handle_cjk_emoji_and_crlf() {
        let src = "const 名字 = '😀';\r\nfoo();\n";
        let starts = line_starts(src);
        // Line 1: "const " (6) + "名字" (2 UTF-16) + " = '" (4) + "😀" (2 UTF-16 surrogate pair)
        let byte_emoji = line_col_utf16_to_byte(src, &starts, 1, 12).unwrap();
        assert_eq!(&src[byte_emoji..byte_emoji + 4], "😀");
        assert_eq!(byte_to_line_col_utf16(src, &starts, byte_emoji), (1, 12));

        let byte_after_emoji = line_col_utf16_to_byte(src, &starts, 1, 14).unwrap();
        assert_eq!(&src[byte_after_emoji..byte_after_emoji + 1], "'");

        // Line 2 after CRLF
        let byte_foo = line_col_utf16_to_byte(src, &starts, 2, 0).unwrap();
        assert_eq!(&src[byte_foo..byte_foo + 3], "foo");
        assert_eq!(clipped_line_text(src, &starts, 2), "foo();");

        // Out-of-bounds line returns None
        assert_eq!(line_col_utf16_to_byte(src, &starts, 0, 0), None);
        assert_eq!(line_col_utf16_to_byte(src, &starts, 99, 0), None);
    }

    #[test]
    fn clipped_line_text_truncates_unicode_safely() {
        let long = "汉".repeat(400);
        let starts = line_starts(&long);
        let clipped = clipped_line_text(&long, &starts, 1);
        assert!(clipped.ends_with('…'));
        assert_eq!(clipped.chars().count(), MAX_LINE_CHARS + 1);
    }
}

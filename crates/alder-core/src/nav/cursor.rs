//! Cursor target identification: determines whether the clicked `(line, col)`
//! lands on a comment, import path string, Rust `mod` declaration, or navigable identifier.

use tree_sitter::Node;

use super::lang::{Lang, is_comment_or_string, is_identifier, is_import_node, is_string_kind};
use super::resolve::unquote_node;

pub(super) enum CursorTarget {
    None,
    ImportPath(String),
    Symbol {
        name: String,
        byte: usize,
        /// True when the clicked identifier is a member/field property (`obj.prop`), not a bare variable.
        is_member: bool,
    },
}

pub(super) fn inspect_cursor(
    root: Node<'_>,
    source: &str,
    lang: Lang,
    byte: usize,
) -> CursorTarget {
    let probe = if byte > 0 && byte >= source.len() {
        byte - 1
    } else {
        byte
    };
    let Some(mut node) = root.descendant_for_byte_range(probe, probe) else {
        return CursorTarget::None;
    };
    if is_in_comment(node) {
        return CursorTarget::None;
    }

    // 1. Clicked inside an import/export/include string literal
    if is_string_kind(node.kind()) || node.parent().is_some_and(|p| is_string_kind(p.kind())) {
        let str_node = if is_string_kind(node.kind()) {
            node
        } else {
            node.parent().unwrap()
        };
        if is_import_node(str_node)
            && let Some(spec) = unquote_node(str_node, source)
            && !spec.is_empty()
        {
            return CursorTarget::ImportPath(spec);
        }
        return CursorTarget::None;
    }

    // 2. Rust `mod foo;` -> jump to `foo.rs` / `foo/mod.rs`
    if lang == Lang::Rust
        && let Some(parent) = node.parent()
        && parent.kind() == "mod_item"
        && parent.child_by_field_name("body").is_none()
        && parent.child_by_field_name("name") == Some(node)
    {
        let mod_name = source[node.byte_range()].trim();
        if !mod_name.is_empty() {
            return CursorTarget::ImportPath(format!("self::{mod_name}"));
        }
    }

    // 3. Identifier / property / type identifier
    if is_comment_or_string(node) {
        return CursorTarget::None;
    }
    if node.child_count() > 0
        && let Some(child) = node.descendant_for_byte_range(probe, probe)
    {
        node = child;
    }
    let text = source.get(node.byte_range()).unwrap_or("").trim();
    if is_identifier(text) && !is_keyword(text) {
        CursorTarget::Symbol {
            name: text.to_owned(),
            byte: node.start_byte(),
            is_member: is_member_property(node),
        }
    } else {
        CursorTarget::None
    }
}

fn is_in_comment(mut node: Node<'_>) -> bool {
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

pub(super) fn is_member_property(node: Node<'_>) -> bool {
    let Some(parent) = node.parent() else {
        return false;
    };
    match parent.kind() {
        "member_expression" => parent.child_by_field_name("property") == Some(node),
        "field_expression" | "selector_expression" => {
            parent.child_by_field_name("field") == Some(node)
        }
        "attribute" => parent.child_by_field_name("attribute") == Some(node),
        "method_invocation" => {
            parent.child_by_field_name("object").is_some()
                && parent.child_by_field_name("name") == Some(node)
        }
        "field_access" => parent.child_by_field_name("field") == Some(node),
        "scoped_identifier" => parent.child_by_field_name("name") == Some(node),
        _ => false,
    }
}

pub(super) fn clean_fallback_token(raw: Option<&str>) -> String {
    raw.unwrap_or("")
        .trim()
        .trim_matches(|c| matches!(c, '\'' | '"' | '`' | ';' | ',' | ')'))
        .to_owned()
}

fn is_keyword(s: &str) -> bool {
    matches!(
        s,
        "if" | "else"
            | "for"
            | "while"
            | "loop"
            | "match"
            | "switch"
            | "case"
            | "break"
            | "continue"
            | "return"
            | "let"
            | "const"
            | "var"
            | "mut"
            | "pub"
            | "fn"
            | "func"
            | "function"
            | "def"
            | "class"
            | "struct"
            | "enum"
            | "trait"
            | "impl"
            | "interface"
            | "type"
            | "import"
            | "export"
            | "from"
            | "as"
            | "in"
            | "of"
            | "new"
            | "async"
            | "await"
            | "try"
            | "catch"
            | "throw"
            | "true"
            | "false"
            | "null"
            | "undefined"
            | "None"
            | "True"
            | "False"
            | "nil"
            | "void"
            | "use"
            | "mod"
            | "where"
            | "static"
            | "private"
            | "public"
            | "protected"
            | "package"
    )
}

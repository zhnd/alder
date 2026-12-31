//! Cursor target identification: determines whether the clicked `(line, col)`
//! lands on a comment, import path, Rust `mod` item, or navigable identifier with
//! its qualifier chain and local receiver type hint.
//!
//! Early-exits on comments, keywords, and string import paths *before* running
//! full-file declaration/import extraction.

use tree_sitter::Node;

use super::extract::analyze_parsed;
use super::lang::{Lang, ParsedFile};
use super::model::{CursorSymbol, CursorTarget, FileAnalysis};
use super::text::{
    is_comment_node, is_identifier_like, is_keyword_token, is_string_literal_kind,
    is_string_or_path_node, line_col_utf16_to_byte, node_text, unquote,
};
use super::type_hint::infer_receiver_type;

/// Analyze the token under `(line_1based, col_utf16)` in a pre-parsed file.
/// Returns `FileAnalysis` only when a navigable identifier was clicked (skipping
/// full-file extraction for comments, keywords, and import path strings).
pub fn analyze_cursor(
    file: &ParsedFile<'_>,
    line_1based: u64,
    col_utf16: u32,
) -> Option<(CursorTarget, Option<FileAnalysis>)> {
    let byte = line_col_utf16_to_byte(file.source, &file.starts, line_1based, col_utf16)?;
    let root = file.tree.root_node();
    let node = find_best_leaf(root, byte, file.source)?;

    // Fast bail-out on comments without walking the rest of the file
    if is_comment_node(node) {
        return Some((CursorTarget::None, None));
    }

    // 1. String literal inside import/export/require/#include or path-like specifier
    if let Some(spec) = extract_clicked_specifier(node, file.source, file.lang) {
        return Some((CursorTarget::ImportPath { specifier: spec }, None));
    }

    // 2. Rust `mod foo;` declaration name -> jump straight to `foo.rs` / `foo/mod.rs`
    if file.lang == Lang::Rust
        && let Some(parent) = node.parent()
        && parent.kind() == "mod_item"
        && parent.child_by_field_name("body").is_none()
        && parent.child_by_field_name("name") == Some(node)
    {
        let mod_name = node_text(node, file.source).trim();
        if !mod_name.is_empty() {
            return Some((
                CursorTarget::ImportPath {
                    specifier: format!("self::{mod_name}"),
                },
                None,
            ));
        }
    }

    // 3. Navigable identifier / property / type identifier
    if !is_identifier_like(node) {
        return Some((CursorTarget::None, None));
    }
    let name = node_text(node, file.source).trim().to_owned();
    if name.is_empty() || is_keyword_token(&name) {
        return Some((CursorTarget::None, None));
    }

    // Only now extract full-file declarations and imports
    let analysis = analyze_parsed(file);
    let cursor_byte = node.start_byte();
    let (qualifier, qualifier_chain) = extract_qualifier(node, file.source, file.lang);

    let on_import = analysis
        .imports
        .iter()
        .find(|imp| cursor_byte >= imp.name_start && cursor_byte < imp.name_end)
        .cloned();

    let on_declaration = analysis
        .declarations
        .iter()
        .find(|d| cursor_byte >= d.name_start && cursor_byte < d.name_end)
        .cloned();

    let receiver_type = qualifier.as_deref().and_then(|q| {
        infer_receiver_type(
            root,
            node,
            file.source,
            file.lang,
            q,
            &analysis.declarations,
        )
    });

    Some((
        CursorTarget::Symbol(Box::new(CursorSymbol {
            name,
            qualifier,
            qualifier_chain,
            receiver_type,
            on_declaration,
            on_import,
            cursor_byte,
        })),
        Some(analysis),
    ))
}

fn find_best_leaf<'a>(root: Node<'a>, byte: usize, source: &str) -> Option<Node<'a>> {
    let probe = |b: usize| -> Option<Node<'a>> {
        let clamped = b.min(source.len().saturating_sub(1));
        root.descendant_for_byte_range(clamped, clamped)
    };
    let n = probe(byte)?;
    if is_identifier_like(n) || is_string_or_path_node(n) || is_comment_node(n) {
        return Some(n);
    }
    if byte > 0
        && let Some(prev) = probe(byte - 1)
        && (is_identifier_like(prev) || is_string_or_path_node(prev))
    {
        return Some(prev);
    }
    Some(n)
}

fn extract_clicked_specifier(node: Node<'_>, source: &str, lang: Lang) -> Option<String> {
    let mut cur = node;
    let mut str_node = None;
    for _ in 0..4 {
        if is_string_literal_kind(cur.kind()) {
            str_node = Some(cur);
            break;
        }
        if is_string_or_path_node(cur) {
            str_node = Some(cur);
        }
        match cur.parent() {
            Some(p) => cur = p,
            None => break,
        }
    }
    let sn = str_node?;
    let raw = unquote(node_text(sn, source));
    if raw.is_empty() || raw.contains('\n') || raw.len() > 240 {
        return None;
    }

    let mut anc = sn.parent();
    while let Some(p) = anc {
        let k = p.kind();
        if matches!(
            k,
            "import_statement"
                | "export_statement"
                | "import_spec"
                | "preproc_include"
                | "import_require_clause"
        ) {
            return Some(raw);
        }
        if k == "call_expression"
            && let Some(func) = p.child_by_field_name("function")
        {
            let fn_txt = node_text(func, source).trim();
            if fn_txt == "require" || fn_txt == "import" {
                return Some(raw);
            }
        }
        anc = p.parent();
    }

    looks_like_specifier(&raw, lang).then_some(raw)
}

fn looks_like_specifier(s: &str, lang: Lang) -> bool {
    if s == "." || s == ".." {
        return true;
    }
    if s.starts_with("./") || s.starts_with("../") || s.starts_with("@/") || s.starts_with("~/") {
        return !s.contains(char::is_whitespace);
    }
    if lang.is_c_like() && (s.ends_with(".h") || s.ends_with(".hpp") || s.ends_with(".hh")) {
        return !s.contains(char::is_whitespace);
    }
    false
}

/// Extract qualifier before `.`, `->`, `?.`, or `::`
/// (e.g. `api.search` -> `Some("api")`, `crate::paths::resolve` -> `["crate", "paths"]`).
fn extract_qualifier(node: Node<'_>, source: &str, lang: Lang) -> (Option<String>, Vec<String>) {
    let Some(parent) = node.parent() else {
        return (None, Vec::new());
    };
    let pk = parent.kind();

    if matches!(
        pk,
        "member_expression"
            | "field_expression"
            | "selector_expression"
            | "attribute"
            | "field_access"
            | "method_invocation"
    ) {
        let member_child = parent
            .child_by_field_name("property")
            .or_else(|| parent.child_by_field_name("field"))
            .or_else(|| parent.child_by_field_name("attribute"))
            .or_else(|| parent.child_by_field_name("name"));
        if member_child == Some(node)
            && let Some(obj) = parent
                .child_by_field_name("object")
                .or_else(|| parent.child_by_field_name("value"))
                .or_else(|| parent.child_by_field_name("operand"))
                .or_else(|| parent.child_by_field_name("argument"))
        {
            let chain = split_chain(node_text(obj, source), &[".", "->", "?."]);
            let last = chain.last().cloned();
            return (last, chain);
        }
    }

    if matches!(
        pk,
        "scoped_identifier" | "scoped_type_identifier" | "qualified_identifier"
    ) && parent.child_by_field_name("name") == Some(node)
        && let Some(path_node) = parent
            .child_by_field_name("path")
            .or_else(|| parent.child_by_field_name("scope"))
    {
        let chain = split_chain(node_text(path_node, source), &["::"]);
        let last = chain.last().cloned();
        return (last, chain);
    }

    if pk == "nested_type_identifier" || pk == "nested_identifier" {
        let txt = node_text(parent, source);
        let me = node_text(node, source);
        if let Some(prefix) = txt.strip_suffix(me).and_then(|s| s.strip_suffix('.')) {
            let chain = split_chain(prefix, &["."]);
            let last = chain.last().cloned();
            return (last, chain);
        }
    }

    if lang == Lang::Go
        && pk == "qualified_type"
        && parent.child_by_field_name("name") == Some(node)
        && let Some(pkg) = parent.child_by_field_name("package")
    {
        let p = node_text(pkg, source).trim().to_owned();
        if !p.is_empty() {
            return (Some(p.clone()), vec![p]);
        }
    }

    (None, Vec::new())
}

fn split_chain(raw: &str, seps: &[&str]) -> Vec<String> {
    let mut parts = vec![raw.trim()];
    for sep in seps {
        parts = parts
            .into_iter()
            .flat_map(|p| p.split(sep))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
    }
    parts
        .into_iter()
        .map(|s| {
            let s = s.trim_start_matches(['&', '*', '(', ' ']);
            let end = s
                .find(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '$')
                .unwrap_or(s.len());
            s[..end].to_owned()
        })
        .filter(|s| !s.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn early_exits_on_comments_keywords_and_import_strings() {
        let src = "// foo bar\nimport { a } from './dep';\nreturn a;\n";
        let pf = ParsedFile::parse(src, Lang::TypeScript, false).unwrap();

        let (t1, a1) = analyze_cursor(&pf, 1, 4).unwrap();
        assert!(matches!(t1, CursorTarget::None) && a1.is_none());

        let (t2, a2) = analyze_cursor(&pf, 2, 20).unwrap();
        assert!(matches!(t2, CursorTarget::ImportPath { specifier } if specifier == "./dep"));
        assert!(a2.is_none());

        let (t3, a3) = analyze_cursor(&pf, 3, 2).unwrap();
        assert!(matches!(t3, CursorTarget::None) && a3.is_none());
    }

    #[test]
    fn extracts_rust_scoped_qualifier_chain_and_mod_path() {
        let src = "pub mod search;\nfn f() { crate::nav::resolve::go(); }\n";
        let pf = ParsedFile::parse(src, Lang::Rust, false).unwrap();

        let (t_mod, _) = analyze_cursor(&pf, 1, 9).unwrap();
        assert!(
            matches!(t_mod, CursorTarget::ImportPath { specifier } if specifier == "self::search")
        );

        let (t_call, _) = analyze_cursor(&pf, 2, 30).unwrap();
        match t_call {
            CursorTarget::Symbol(sym) => {
                assert_eq!(sym.name, "go");
                assert_eq!(sym.qualifier.as_deref(), Some("resolve"));
                assert_eq!(sym.qualifier_chain, vec!["crate", "nav", "resolve"]);
            }
            other => panic!("expected Symbol, got {other:?}"),
        }
    }
}

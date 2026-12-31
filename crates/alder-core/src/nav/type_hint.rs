//! Local receiver type-hint inference using zero-allocation `TreeCursor` traversal.
//!
//! Resolves `receiver.method()` / `receiver::fn()` by checking `this`/`self`,
//! uppercase type receivers, explicit parameter/variable type annotations (unwrapping
//! smart pointers and wrapper generics like `Arc<T>`, `Option<T>`, `Promise<T>`),
//! and constructor/clone RHS hints (`new Foo()`, `Foo::new()`, `Arc::clone(&x)`).

use tree_sitter::Node;

use super::extract::extract_go_receiver_type;
use super::lang::Lang;
use super::model::DeclInfo;
use super::text::node_text;

pub fn infer_receiver_type(
    root: Node<'_>,
    cursor_node: Node<'_>,
    source: &str,
    lang: Lang,
    receiver: &str,
    declarations: &[DeclInfo],
) -> Option<String> {
    if matches!(receiver, "this" | "self" | "Self") {
        let pos = cursor_node.start_byte();
        if let Some(enclosing) = declarations
            .iter()
            .filter(|d| d.container.is_some() && d.scope_start <= pos && pos <= d.scope_end)
            .min_by_key(|d| d.scope_end - d.scope_start)
        {
            return enclosing.container.clone();
        }
        return find_enclosing_container_name(cursor_node, source, lang);
    }

    if receiver
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_uppercase())
    {
        return Some(receiver.to_owned());
    }

    infer_binding_type(root, cursor_node, source, lang, receiver, 0)
}

fn infer_binding_type(
    root: Node<'_>,
    cursor_node: Node<'_>,
    source: &str,
    lang: Lang,
    var_name: &str,
    depth: usize,
) -> Option<String> {
    if depth > 2 {
        return None;
    }
    let pos = cursor_node.start_byte();
    let mut scope_nodes = Vec::new();
    let mut cur = cursor_node.parent();
    while let Some(p) = cur {
        if is_scope_node(p.kind()) {
            scope_nodes.push(p);
        }
        cur = p.parent();
    }
    scope_nodes.push(root);

    for scope in scope_nodes {
        if let Some(found) = scan_scope_for_var_type(scope, pos, source, lang, var_name) {
            if let Some(alias_var) = found.strip_prefix("@alias:") {
                if let Some(resolved) =
                    infer_binding_type(root, cursor_node, source, lang, alias_var, depth + 1)
                {
                    return Some(resolved);
                }
            } else {
                return Some(found);
            }
        }
    }
    None
}

/// Zero-allocation pre-order walk of `scope` via `TreeCursor`.
fn scan_scope_for_var_type(
    scope: Node<'_>,
    cursor_byte: usize,
    source: &str,
    lang: Lang,
    var_name: &str,
) -> Option<String> {
    let mut cursor = scope.walk();
    loop {
        let node = cursor.node();
        let k = node.kind();

        let skip_subtree = (node != scope
            && is_function_node(k)
            && !(node.start_byte() <= cursor_byte && cursor_byte <= node.end_byte()))
            || (node.start_byte() > cursor_byte && !is_parameter_node(k));

        if !skip_subtree {
            if let Some(found) = match_var_type(node, source, lang, var_name) {
                return Some(found);
            }
            if cursor.goto_first_child() {
                continue;
            }
        }

        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return None;
            }
        }
    }
}

fn match_var_type(node: Node<'_>, source: &str, lang: Lang, var_name: &str) -> Option<String> {
    let k = node.kind();
    match lang {
        Lang::TypeScript | Lang::Tsx | Lang::JavaScript => {
            if matches!(k, "required_parameter" | "optional_parameter")
                && node
                    .child_by_field_name("pattern")
                    .is_some_and(|p| node_text(p, source).trim() == var_name)
                && let Some(ty) = node.child_by_field_name("type")
            {
                return extract_primary_type_name(node_text(ty, source));
            }
            if k == "variable_declarator"
                && node
                    .child_by_field_name("name")
                    .is_some_and(|n| node_text(n, source).trim() == var_name)
            {
                if let Some(ty) = node.child_by_field_name("type")
                    && let Some(t) = extract_primary_type_name(node_text(ty, source))
                {
                    return Some(t);
                }
                if let Some(val) = node.child_by_field_name("value") {
                    return extract_rhs_type_hint(val, source, lang);
                }
            }
        }
        Lang::Rust => {
            if k == "parameter"
                && node
                    .child_by_field_name("pattern")
                    .is_some_and(|p| strip_rust_mut(node_text(p, source)) == var_name)
                && let Some(ty) = node.child_by_field_name("type")
            {
                return extract_primary_type_name(node_text(ty, source));
            }
            if k == "let_declaration"
                && node
                    .child_by_field_name("pattern")
                    .is_some_and(|p| strip_rust_mut(node_text(p, source)) == var_name)
            {
                if let Some(ty) = node.child_by_field_name("type")
                    && let Some(t) = extract_primary_type_name(node_text(ty, source))
                {
                    return Some(t);
                }
                if let Some(val) = node.child_by_field_name("value") {
                    return extract_rhs_type_hint(val, source, lang);
                }
            }
        }
        Lang::Go => {
            if k == "parameter_declaration"
                && let Some(ty) = node.child_by_field_name("type")
            {
                let mut c = node.walk();
                for ch in node.children(&mut c) {
                    if ch.kind() == "identifier" && node_text(ch, source) == var_name {
                        return extract_primary_type_name(node_text(ty, source));
                    }
                }
            }
            if k == "short_var_declaration"
                && let Some(lhs) = node.child_by_field_name("left")
                && let Some(rhs) = node.child_by_field_name("right")
                && node_text(lhs, source).trim() == var_name
            {
                return extract_rhs_type_hint(rhs, source, lang);
            }
        }
        Lang::Python => {
            if matches!(k, "typed_parameter" | "typed_default_parameter") {
                let mut c = node.walk();
                let ident = node.children(&mut c).find(|ch| ch.kind() == "identifier");
                if ident.is_some_and(|n| node_text(n, source) == var_name)
                    && let Some(ty) = node.child_by_field_name("type")
                {
                    return extract_primary_type_name(node_text(ty, source));
                }
            }
            if k == "assignment"
                && node
                    .child_by_field_name("left")
                    .is_some_and(|l| node_text(l, source).trim() == var_name)
            {
                if let Some(ty) = node.child_by_field_name("type")
                    && let Some(t) = extract_primary_type_name(node_text(ty, source))
                {
                    return Some(t);
                }
                if let Some(rhs) = node.child_by_field_name("right") {
                    return extract_rhs_type_hint(rhs, source, lang);
                }
            }
        }
        Lang::Java | Lang::C | Lang::Cpp => {
            if matches!(
                k,
                "formal_parameter"
                    | "local_variable_declaration"
                    | "parameter_declaration"
                    | "declaration"
            ) && let Some(ty) = node.child_by_field_name("type")
                && node_text(node, source).contains(var_name)
            {
                return extract_primary_type_name(node_text(ty, source));
            }
        }
    }
    None
}

fn strip_rust_mut(s: &str) -> &str {
    s.trim().strip_prefix("mut ").unwrap_or(s.trim()).trim()
}

/// Extract a concrete type name from a type annotation string, unwrapping common
/// smart-pointer / container wrappers (`Arc<Alder>` -> `Alder`, `Option<&Foo>` -> `Foo`,
/// `Promise<Response>` -> `Response`, `State<'_, Arc<Alder>>` -> `Alder`).
pub fn extract_primary_type_name(raw: &str) -> Option<String> {
    const WRAPPERS: &[&str] = &[
        "Arc",
        "Rc",
        "Box",
        "Option",
        "Result",
        "Mutex",
        "RwLock",
        "State",
        "Ref",
        "RefMut",
        "Weak",
        "Pin",
        "Cow",
        "Promise",
        "Array",
        "Readonly",
        "Partial",
        "Required",
        "NonNullable",
        "Optional",
        "List",
        "Sequence",
        "unique_ptr",
        "shared_ptr",
        "weak_ptr",
    ];

    let mut s = raw.trim().strip_prefix(':').unwrap_or(raw.trim()).trim();

    for _ in 0..5 {
        let stripped = s.trim_start_matches(['&', '*', '(', ' ']);
        let cleaned = stripped
            .strip_prefix("mut ")
            .or_else(|| stripped.strip_prefix("dyn "))
            .or_else(|| stripped.strip_prefix("impl "))
            .unwrap_or(stripped)
            .trim();
        let first_branch = first_top_level_union_branch(cleaned);

        if let Some(op) = first_branch.find(['<', '[']) {
            let head = first_branch[..op].trim();
            let head_ident = head
                .rsplit("::")
                .next()
                .unwrap_or(head)
                .rsplit('.')
                .next()
                .unwrap_or(head)
                .trim();
            if WRAPPERS.contains(&head_ident) {
                let close_ch = if first_branch.as_bytes()[op] == b'<' {
                    '>'
                } else {
                    ']'
                };
                if let Some(cl) = first_branch.rfind(close_ch)
                    && cl > op + 1
                {
                    let inner = &first_branch[op + 1..cl];
                    if let Some(arg) = split_top_level_commas(inner)
                        .into_iter()
                        .find(|a| !a.trim().starts_with('\''))
                    {
                        s = arg;
                        continue;
                    }
                }
            }
            return clean_type_ident(head);
        }
        return clean_type_ident(first_branch);
    }
    None
}

fn first_top_level_union_branch(s: &str) -> &str {
    let mut depth = 0usize;
    for (i, ch) in s.char_indices() {
        match ch {
            '<' | '[' | '(' => depth += 1,
            '>' | ']' | ')' => depth = depth.saturating_sub(1),
            '|' if depth == 0 => return s[..i].trim(),
            _ => {}
        }
    }
    s.trim()
}

fn split_top_level_commas(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (i, ch) in s.char_indices() {
        match ch {
            '<' | '[' | '(' => depth += 1,
            '>' | ']' | ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                out.push(&s[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    if start <= s.len() {
        out.push(&s[start..]);
    }
    out
}

fn clean_type_ident(raw: &str) -> Option<String> {
    let tail = raw.rsplit("::").next().unwrap_or(raw);
    let tail = tail.rsplit('.').next().unwrap_or(tail).trim();
    let end = tail
        .find(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '$')
        .unwrap_or(tail.len());
    let ident = &tail[..end];
    if ident.len() < 2
        || matches!(
            ident,
            "string"
                | "number"
                | "boolean"
                | "any"
                | "unknown"
                | "never"
                | "void"
                | "object"
                | "str"
                | "usize"
                | "isize"
                | "u8"
                | "u16"
                | "u32"
                | "u64"
                | "i8"
                | "i16"
                | "i32"
                | "i64"
                | "f32"
                | "f64"
                | "bool"
                | "int"
                | "float"
                | "dict"
                | "list"
                | "tuple"
                | "set"
                | "error"
                | "byte"
                | "rune"
        )
    {
        return None;
    }
    Some(ident.to_owned())
}

fn extract_rhs_type_hint(val: Node<'_>, source: &str, lang: Lang) -> Option<String> {
    let txt = node_text(val, source).trim();
    if let Some(rest) = txt.strip_prefix("new ") {
        return clean_type_ident(rest);
    }
    if lang == Lang::Rust {
        if (txt.starts_with("Arc::clone(") || txt.starts_with("Rc::clone("))
            && let Some(inner) = txt.split('(').nth(1).and_then(|s| s.split(')').next())
        {
            let alias = inner.trim().trim_start_matches('&').trim();
            if !alias.is_empty() && alias.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                return Some(format!("@alias:{alias}"));
            }
        }
        if let Some((head, _)) = txt.split_once("::").or_else(|| txt.split_once('{')) {
            let clean = head.trim();
            if clean.chars().next().is_some_and(|c| c.is_ascii_uppercase()) {
                return clean_type_ident(clean);
            }
        }
    }
    if lang == Lang::Go {
        let stripped = txt.trim_start_matches('&').trim();
        if let Some((head, _)) = stripped.split_once('{') {
            return clean_type_ident(head);
        }
        if let Some(rest) = stripped.strip_prefix("New")
            && rest.chars().next().is_some_and(|c| c.is_ascii_uppercase())
        {
            return clean_type_ident(rest);
        }
    }
    if lang == Lang::Python
        && let Some((head, _)) = txt.split_once('(')
    {
        let tail = head.rsplit('.').next().unwrap_or(head).trim();
        if tail.chars().next().is_some_and(|c| c.is_ascii_uppercase()) {
            return clean_type_ident(tail);
        }
    }
    None
}

fn find_enclosing_container_name(mut node: Node<'_>, source: &str, lang: Lang) -> Option<String> {
    while let Some(p) = node.parent() {
        match (lang, p.kind()) {
            (Lang::Rust, "impl_item") => {
                if let Some(ty) = p.child_by_field_name("type") {
                    return extract_primary_type_name(node_text(ty, source));
                }
            }
            (Lang::Rust, "trait_item") => {
                if let Some(n) = p.child_by_field_name("name") {
                    return Some(node_text(n, source).to_owned());
                }
            }
            (Lang::Go, "method_declaration") => {
                if let Some(recv) = p.child_by_field_name("receiver") {
                    return extract_go_receiver_type(recv, source);
                }
            }
            (
                _,
                "class_declaration"
                | "abstract_class_declaration"
                | "class_definition"
                | "class_specifier"
                | "struct_specifier"
                | "interface_declaration"
                | "record_declaration",
            ) => {
                if let Some(n) = p.child_by_field_name("name") {
                    return Some(node_text(n, source).to_owned());
                }
            }
            _ => {}
        }
        node = p;
    }
    None
}

fn is_scope_node(kind: &str) -> bool {
    matches!(
        kind,
        "block"
            | "statement_block"
            | "compound_statement"
            | "function_declaration"
            | "function_expression"
            | "arrow_function"
            | "method_definition"
            | "function_item"
            | "closure_expression"
            | "function_definition"
            | "method_declaration"
            | "constructor_declaration"
    )
}

fn is_function_node(kind: &str) -> bool {
    matches!(
        kind,
        "function_declaration"
            | "function_expression"
            | "arrow_function"
            | "method_definition"
            | "function_item"
            | "closure_expression"
            | "function_definition"
            | "method_declaration"
            | "constructor_declaration"
    )
}

fn is_parameter_node(kind: &str) -> bool {
    matches!(
        kind,
        "required_parameter"
            | "optional_parameter"
            | "parameter"
            | "parameter_declaration"
            | "typed_parameter"
            | "typed_default_parameter"
            | "formal_parameter"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unwraps_nested_generic_wrappers_and_ignores_primitives() {
        assert_eq!(
            extract_primary_type_name("State<'_, Arc<Alder>>").as_deref(),
            Some("Alder")
        );
        assert_eq!(
            extract_primary_type_name(": Promise<Readonly<UserProfile> | null>").as_deref(),
            Some("UserProfile")
        );
        assert_eq!(
            extract_primary_type_name("Optional[List[Item]]").as_deref(),
            Some("Item")
        );
        assert_eq!(
            extract_primary_type_name("std::shared_ptr<Engine>").as_deref(),
            Some("Engine")
        );
        assert_eq!(extract_primary_type_name("Option<&mut str>"), None);
        assert_eq!(extract_primary_type_name(": string | null"), None);
    }
}

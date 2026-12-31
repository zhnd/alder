//! Rust AST extractor (`use` trees, `mod`, structs, enums, traits, impls, functions, locals).

use tree_sitter::Node;

use super::super::NavSymbolKind;
use super::super::model::{ImportBinding, ReExport};
use super::super::text::node_text;
use super::super::type_hint::extract_primary_type_name;
use super::ExtractState;

pub(super) fn walk(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    let is_pub = has_visibility(node);
    match node.kind() {
        "use_declaration" => {
            if let Some(arg) = node.child_by_field_name("argument") {
                extract_use(s, arg, "", is_pub);
            }
            return;
        }
        "mod_item" => {
            if let Some(name) = node.child_by_field_name("name") {
                let mod_name = node_text(name, s.source).to_owned();
                s.push_decl(name, NavSymbolKind::Module, container, is_pub, false, scope);
                if node.child_by_field_name("body").is_none() {
                    let spec = format!("self::{mod_name}");
                    s.imports.push(ImportBinding {
                        local_name: mod_name.clone(),
                        imported_name: None,
                        specifier: spec.clone(),
                        is_namespace: true,
                        is_default: false,
                        name_start: name.start_byte(),
                        name_end: name.end_byte(),
                    });
                    if is_pub {
                        s.re_exports.push(ReExport {
                            exported_name: Some(mod_name),
                            original_name: None,
                            specifier: spec,
                            is_local_spread: false,
                        });
                    }
                    return;
                }
                if let Some(body) = node.child_by_field_name("body") {
                    s.walk_children(
                        body,
                        None,
                        false,
                        (body.start_byte(), body.end_byte()),
                        false,
                    );
                }
            }
            return;
        }
        "function_item" | "function_signature_item" => {
            if let Some(name) = node.child_by_field_name("name") {
                let kind = if container.is_some() {
                    NavSymbolKind::Method
                } else {
                    NavSymbolKind::Function
                };
                s.push_decl(name, kind, container, is_pub, in_function, scope);
            }
            let fn_scope = (node.start_byte(), node.end_byte());
            if let Some(params) = node.child_by_field_name("parameters") {
                let mut c = params.walk();
                for ch in params.children(&mut c) {
                    if ch.kind() == "parameter"
                        && let Some(pat) = ch.child_by_field_name("pattern")
                    {
                        collect_pattern_idents(s, pat, fn_scope);
                    }
                }
            }
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fn_scope, false);
            }
            return;
        }
        "struct_item" => {
            let s_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Struct,
                    container,
                    is_pub,
                    in_function,
                    scope,
                );
            }
            if let Some(body) = node.child_by_field_name("body") {
                let bs = (body.start_byte(), body.end_byte());
                let mut c = body.walk();
                for ch in body.children(&mut c) {
                    if ch.kind() == "field_declaration"
                        && let Some(fn_node) = ch.child_by_field_name("name")
                    {
                        s.push_decl(
                            fn_node,
                            NavSymbolKind::Field,
                            s_name.as_deref(),
                            has_visibility(ch),
                            false,
                            bs,
                        );
                    }
                }
            }
            return;
        }
        "enum_item" => {
            let e_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Enum,
                    container,
                    is_pub,
                    in_function,
                    scope,
                );
            }
            if let Some(body) = node.child_by_field_name("body") {
                let bs = (body.start_byte(), body.end_byte());
                let mut c = body.walk();
                for ch in body.children(&mut c) {
                    if ch.kind() == "enum_variant"
                        && let Some(vn) = ch.child_by_field_name("name")
                    {
                        s.push_decl(
                            vn,
                            NavSymbolKind::Field,
                            e_name.as_deref(),
                            is_pub,
                            false,
                            bs,
                        );
                    }
                }
            }
            return;
        }
        "trait_item" => {
            let t_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Trait,
                    container,
                    is_pub,
                    in_function,
                    scope,
                );
            }
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(
                    body,
                    t_name.as_deref(),
                    false,
                    (body.start_byte(), body.end_byte()),
                    false,
                );
            }
            return;
        }
        "impl_item" => {
            let ty_name = node
                .child_by_field_name("type")
                .and_then(|t| extract_primary_type_name(node_text(t, s.source)));
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(
                    body,
                    ty_name.as_deref(),
                    false,
                    (body.start_byte(), body.end_byte()),
                    false,
                );
            }
            return;
        }
        "type_item" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Type,
                    container,
                    is_pub,
                    in_function,
                    scope,
                );
            }
            return;
        }
        "const_item" | "static_item" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Const,
                    container,
                    is_pub,
                    in_function,
                    scope,
                );
            }
            return;
        }
        "macro_definition" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Function,
                    container,
                    true,
                    in_function,
                    scope,
                );
            }
            return;
        }
        "let_declaration" => {
            if let Some(pat) = node.child_by_field_name("pattern") {
                collect_pattern_idents(s, pat, scope);
            }
            if let Some(val) = node.child_by_field_name("value") {
                s.walk(val, container, true, scope, false);
            }
            return;
        }
        "closure_expression" => {
            let cs = (node.start_byte(), node.end_byte());
            if let Some(params) = node.child_by_field_name("parameters") {
                collect_pattern_idents(s, params, cs);
            }
            if let Some(body) = node.child_by_field_name("body") {
                s.walk(body, container, true, cs, false);
            }
            return;
        }
        "block" => {
            let bs = (node.start_byte(), node.end_byte());
            s.walk_children(node, container, in_function, bs, false);
            return;
        }
        _ => {}
    }
    s.walk_children(node, container, in_function, scope, false);
}

fn collect_pattern_idents(s: &mut ExtractState<'_>, node: Node<'_>, scope: (usize, usize)) {
    if node.kind() == "identifier" {
        s.push_decl(node, NavSymbolKind::Variable, None, false, true, scope);
        return;
    }
    let mut c = node.walk();
    for ch in node.children(&mut c) {
        if !matches!(
            ch.kind(),
            "type_identifier" | "primitive_type" | "scoped_identifier"
        ) {
            collect_pattern_idents(s, ch, scope);
        }
    }
}

fn extract_use(s: &mut ExtractState<'_>, node: Node<'_>, prefix: &str, is_pub: bool) {
    let join = |p: &str, tail: &str| {
        if p.is_empty() {
            tail.to_owned()
        } else if tail.is_empty() {
            p.to_owned()
        } else {
            format!("{p}::{tail}")
        }
    };
    match node.kind() {
        "scoped_use_list" => {
            let next_prefix = node
                .child_by_field_name("path")
                .map(|p| join(prefix, node_text(p, s.source).trim()))
                .unwrap_or_else(|| prefix.to_owned());
            if let Some(list) = node.child_by_field_name("list") {
                extract_use(s, list, &next_prefix, is_pub);
            }
        }
        "use_list" => {
            let mut c = node.walk();
            for ch in node.children(&mut c) {
                if !matches!(ch.kind(), "{" | "}" | ",") {
                    extract_use(s, ch, prefix, is_pub);
                }
            }
        }
        "use_wildcard" => {
            let path = node
                .child(0)
                .filter(|n| n.kind() != "*")
                .map(|p| join(prefix, node_text(p, s.source).trim()))
                .unwrap_or_else(|| prefix.to_owned());
            if !path.is_empty() && is_pub {
                s.re_exports.push(ReExport {
                    exported_name: None,
                    original_name: None,
                    specifier: path,
                    is_local_spread: false,
                });
            }
        }
        "use_as_clause" => {
            let (Some(path_node), Some(alias_node)) = (
                node.child_by_field_name("path"),
                node.child_by_field_name("alias"),
            ) else {
                return;
            };
            let full = join(prefix, node_text(path_node, s.source).trim());
            let alias = node_text(alias_node, s.source).trim().to_owned();
            let orig = full.rsplit("::").next().unwrap_or(&full).to_owned();
            // Keep `imported_name: Some(orig)` even for lowercase items (e.g. `use crate::paths::resolve as res;`),
            // while setting `is_namespace` for lowercase items so module aliases (`use crate::paths as p;`) work too.
            let is_ns = orig.chars().next().is_some_and(|c| c.is_ascii_lowercase());
            s.imports.push(ImportBinding {
                local_name: alias.clone(),
                imported_name: Some(orig.clone()),
                specifier: full.clone(),
                is_namespace: is_ns,
                is_default: false,
                name_start: alias_node.start_byte(),
                name_end: alias_node.end_byte(),
            });
            if is_pub {
                s.re_exports.push(ReExport {
                    exported_name: Some(alias),
                    original_name: Some(orig),
                    specifier: full,
                    is_local_spread: false,
                });
            }
        }
        "scoped_identifier" | "identifier" | "self" => {
            let raw = node_text(node, s.source).trim();
            let full = if raw == "self" {
                prefix.to_owned()
            } else {
                join(prefix, raw)
            };
            if full.is_empty() {
                return;
            }
            let local = full.rsplit("::").next().unwrap_or(&full).to_owned();
            let name_node = if node.kind() == "scoped_identifier" {
                node.child_by_field_name("name").unwrap_or(node)
            } else {
                node
            };
            let is_ns = local.chars().next().is_some_and(|c| c.is_ascii_lowercase());
            s.imports.push(ImportBinding {
                local_name: local.clone(),
                imported_name: Some(local.clone()),
                specifier: full.clone(),
                is_namespace: is_ns,
                is_default: false,
                name_start: name_node.start_byte(),
                name_end: name_node.end_byte(),
            });
            if is_pub {
                s.re_exports.push(ReExport {
                    exported_name: Some(local.clone()),
                    original_name: Some(local),
                    specifier: full,
                    is_local_spread: false,
                });
            }
        }
        _ => {}
    }
}

fn has_visibility(node: Node<'_>) -> bool {
    let mut c = node.walk();
    node.children(&mut c)
        .any(|ch| ch.kind() == "visibility_modifier")
}

#[cfg(test)]
mod tests {
    use super::super::super::NavSymbolKind;
    use super::super::super::lang::Lang;
    use super::super::extract_file_analysis;

    #[test]
    fn extracts_rust_nested_use_and_keeps_lowercase_fn_imported_name() {
        let src = r#"
pub mod search;
use crate::paths::{resolve, to_rel as rel};
pub use super::log::*;
pub struct Engine { pub id: u32 }
impl Engine { pub fn start(&self) {} }
"#;
        let a = extract_file_analysis(src, Lang::Rust, false).unwrap();
        // Both `resolve` and `rel` preserve `imported_name` so function imports jump to the fn line!
        assert!(a.imports.iter().any(|i| {
            i.local_name == "resolve"
                && i.imported_name.as_deref() == Some("resolve")
                && i.specifier == "crate::paths::resolve"
        }));
        assert!(
            a.imports
                .iter()
                .any(|i| { i.local_name == "rel" && i.imported_name.as_deref() == Some("to_rel") })
        );
        assert!(
            a.re_exports
                .iter()
                .any(|r| r.exported_name.is_none() && r.specifier == "super::log")
        );
        assert!(a.declarations.iter().any(|d| {
            d.name == "start"
                && d.container.as_deref() == Some("Engine")
                && d.kind == NavSymbolKind::Method
        }));
    }
}

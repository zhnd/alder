//! ESM `import` / `export` / barrel re-export and CommonJS `require(...)`
//! binding extractors for TypeScript / TSX / JavaScript.

use tree_sitter::Node;

use super::super::super::model::{ImportBinding, ReExport};
use super::super::super::text::{is_string_literal_kind, node_text, unquote};
use super::super::{ExtractState, first_child_of_kind};

pub(super) fn extract_import(s: &mut ExtractState<'_>, node: Node<'_>) {
    let Some(src_node) = node.child_by_field_name("source") else {
        return;
    };
    let specifier = unquote(node_text(src_node, s.source));
    if specifier.is_empty() {
        return;
    }

    let mut stack = vec![node];
    while let Some(cur) = stack.pop() {
        match cur.kind() {
            "import_clause" => {
                let mut c = cur.walk();
                for ch in cur.children(&mut c) {
                    if ch.kind() == "identifier" {
                        s.imports.push(ImportBinding {
                            local_name: node_text(ch, s.source).to_owned(),
                            imported_name: Some("default".to_owned()),
                            specifier: specifier.clone(),
                            is_namespace: false,
                            is_default: true,
                            name_start: ch.start_byte(),
                            name_end: ch.end_byte(),
                        });
                    } else {
                        stack.push(ch);
                    }
                }
            }
            "namespace_import" => {
                if let Some(id) = first_child_of_kind(cur, "identifier") {
                    s.imports.push(ImportBinding {
                        local_name: node_text(id, s.source).to_owned(),
                        imported_name: None,
                        specifier: specifier.clone(),
                        is_namespace: true,
                        is_default: false,
                        name_start: id.start_byte(),
                        name_end: id.end_byte(),
                    });
                }
            }
            "import_specifier" => {
                let orig = cur.child_by_field_name("name");
                let alias = cur.child_by_field_name("alias");
                if let Some(o) = orig {
                    let local_node = alias.unwrap_or(o);
                    let orig_name = node_text(o, s.source).to_owned();
                    s.imports.push(ImportBinding {
                        local_name: node_text(local_node, s.source).to_owned(),
                        imported_name: Some(orig_name.clone()),
                        specifier: specifier.clone(),
                        is_namespace: false,
                        is_default: false,
                        name_start: local_node.start_byte(),
                        name_end: local_node.end_byte(),
                    });
                    if let Some(a) = alias
                        && a != o
                    {
                        s.imports.push(ImportBinding {
                            local_name: orig_name.clone(),
                            imported_name: Some(orig_name),
                            specifier: specifier.clone(),
                            is_namespace: false,
                            is_default: false,
                            name_start: o.start_byte(),
                            name_end: o.end_byte(),
                        });
                    }
                }
            }
            "named_imports" | "import_statement" => {
                let mut c = cur.walk();
                for ch in cur.children(&mut c) {
                    if ch != src_node {
                        stack.push(ch);
                    }
                }
            }
            _ => {}
        }
    }
}

pub(super) fn extract_cjs_binding(s: &mut ExtractState<'_>, name_node: Node<'_>, specifier: &str) {
    if name_node.kind() == "identifier" {
        s.imports.push(ImportBinding {
            local_name: node_text(name_node, s.source).to_owned(),
            imported_name: None,
            specifier: specifier.to_owned(),
            is_namespace: true,
            is_default: true,
            name_start: name_node.start_byte(),
            name_end: name_node.end_byte(),
        });
        return;
    }
    let mut c = name_node.walk();
    for ch in name_node.children(&mut c) {
        if ch.kind() == "shorthand_property_identifier_pattern" {
            let n = node_text(ch, s.source).to_owned();
            s.imports.push(ImportBinding {
                local_name: n.clone(),
                imported_name: Some(n),
                specifier: specifier.to_owned(),
                is_namespace: false,
                is_default: false,
                name_start: ch.start_byte(),
                name_end: ch.end_byte(),
            });
        } else if ch.kind() == "pair_pattern"
            && let Some(k) = ch.child_by_field_name("key")
            && let Some(v) = ch.child_by_field_name("value")
            && v.kind() == "identifier"
        {
            s.imports.push(ImportBinding {
                local_name: node_text(v, s.source).to_owned(),
                imported_name: Some(node_text(k, s.source).to_owned()),
                specifier: specifier.to_owned(),
                is_namespace: false,
                is_default: false,
                name_start: v.start_byte(),
                name_end: v.end_byte(),
            });
        }
    }
}

pub(super) fn extract_export(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    let source_spec = node
        .child_by_field_name("source")
        .map(|n| unquote(node_text(n, s.source)));

    if let Some(spec) = source_spec {
        let mut found_clause = false;
        let mut c = node.walk();
        for ch in node.children(&mut c) {
            if ch.kind() == "export_clause" {
                found_clause = true;
                let mut ec = ch.walk();
                for sp in ch.children(&mut ec) {
                    if sp.kind() == "export_specifier"
                        && let Some(orig) = sp.child_by_field_name("name")
                    {
                        let alias = sp.child_by_field_name("alias");
                        let orig_name = node_text(orig, s.source).to_owned();
                        let exp_name = alias
                            .map(|a| node_text(a, s.source).to_owned())
                            .unwrap_or_else(|| orig_name.clone());
                        s.re_exports.push(ReExport {
                            exported_name: Some(exp_name.clone()),
                            original_name: Some(orig_name.clone()),
                            specifier: spec.clone(),
                            is_local_spread: false,
                        });
                        s.imports.push(ImportBinding {
                            local_name: orig_name.clone(),
                            imported_name: Some(orig_name.clone()),
                            specifier: spec.clone(),
                            is_namespace: false,
                            is_default: false,
                            name_start: orig.start_byte(),
                            name_end: orig.end_byte(),
                        });
                        if let Some(a) = alias
                            && a != orig
                        {
                            s.imports.push(ImportBinding {
                                local_name: exp_name,
                                imported_name: Some(orig_name),
                                specifier: spec.clone(),
                                is_namespace: false,
                                is_default: false,
                                name_start: a.start_byte(),
                                name_end: a.end_byte(),
                            });
                        }
                    }
                }
            } else if ch.kind() == "namespace_export" {
                found_clause = true;
                if let Some(id) = first_child_of_kind(ch, "identifier") {
                    s.re_exports.push(ReExport {
                        exported_name: Some(node_text(id, s.source).to_owned()),
                        original_name: None,
                        specifier: spec.clone(),
                        is_local_spread: false,
                    });
                }
            }
        }
        if !found_clause {
            s.re_exports.push(ReExport {
                exported_name: None,
                original_name: None,
                specifier: spec,
                is_local_spread: false,
            });
        }
        return;
    }

    let mut c = node.walk();
    for ch in node.children(&mut c) {
        if ch.kind() == "export_clause" {
            let mut ec = ch.walk();
            for sp in ch.children(&mut ec) {
                if sp.kind() == "export_specifier"
                    && let Some(orig) = sp.child_by_field_name("name")
                {
                    s.locally_exported_names
                        .insert(node_text(orig, s.source).to_owned());
                }
            }
        } else {
            s.walk(ch, container, in_function, scope, true);
        }
    }
}

pub(super) fn extract_require_specifier(val: Node<'_>, source: &str) -> Option<String> {
    if val.kind() != "call_expression" {
        return None;
    }
    let func = val.child_by_field_name("function")?;
    if node_text(func, source).trim() != "require" {
        return None;
    }
    let args = val.child_by_field_name("arguments")?;
    let mut c = args.walk();
    let arg = args
        .children(&mut c)
        .find(|ch| is_string_literal_kind(ch.kind()))?;
    let s = unquote(node_text(arg, source));
    (!s.is_empty()).then_some(s)
}

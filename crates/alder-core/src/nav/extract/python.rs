//! Python AST extractor (imports, `__init__.py` re-exports, classes, functions, assignments).

use tree_sitter::Node;

use super::super::NavSymbolKind;
use super::super::model::{ImportBinding, ReExport};
use super::super::text::node_text;
use super::{ExtractState, first_child_of_kind};

pub(super) fn walk(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    match node.kind() {
        "import_statement" => {
            extract_import(s, node);
            return;
        }
        "import_from_statement" => {
            extract_import_from(s, node);
            return;
        }
        "class_definition" => {
            let c_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                let exp = !node_text(name, s.source).starts_with('_');
                s.push_decl(
                    name,
                    NavSymbolKind::Class,
                    container,
                    exp,
                    in_function,
                    scope,
                );
            }
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(
                    body,
                    c_name.as_deref(),
                    false,
                    (body.start_byte(), body.end_byte()),
                    false,
                );
            }
            return;
        }
        "function_definition" => {
            if let Some(name) = node.child_by_field_name("name") {
                let n_txt = node_text(name, s.source);
                let exp = !in_function && !n_txt.starts_with('_');
                let kind = if container.is_some() {
                    NavSymbolKind::Method
                } else {
                    NavSymbolKind::Function
                };
                s.push_decl(name, kind, container, exp, in_function, scope);
            }
            let fs = (node.start_byte(), node.end_byte());
            if let Some(params) = node.child_by_field_name("parameters") {
                let mut c = params.walk();
                for ch in params.children(&mut c) {
                    let id = if ch.kind() == "identifier" {
                        Some(ch)
                    } else {
                        first_child_of_kind(ch, "identifier")
                    };
                    if let Some(n) = id {
                        s.push_decl(n, NavSymbolKind::Variable, None, false, true, fs);
                    }
                }
            }
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fs, false);
            }
            return;
        }
        "assignment" => {
            if let Some(lhs) = node.child_by_field_name("left")
                && lhs.kind() == "identifier"
            {
                let n_txt = node_text(lhs, s.source);
                let exp = !in_function && !n_txt.starts_with('_');
                let kind = if !in_function && n_txt.chars().all(|c| !c.is_ascii_lowercase()) {
                    NavSymbolKind::Const
                } else {
                    NavSymbolKind::Variable
                };
                s.push_decl(lhs, kind, container, exp, in_function, scope);
            }
            return;
        }
        _ => {}
    }
    s.walk_children(node, container, in_function, scope, false);
}

fn extract_import(s: &mut ExtractState<'_>, node: Node<'_>) {
    let mut c = node.walk();
    for ch in node.children(&mut c) {
        match ch.kind() {
            "dotted_name" => {
                let spec = node_text(ch, s.source).trim().to_owned();
                let local = spec.split('.').next().unwrap_or(&spec).to_owned();
                s.imports.push(ImportBinding {
                    local_name: local,
                    imported_name: None,
                    specifier: spec,
                    is_namespace: true,
                    is_default: false,
                    name_start: ch.start_byte(),
                    name_end: ch.end_byte(),
                });
            }
            "aliased_import" => {
                if let Some(orig) = ch.child_by_field_name("name")
                    && let Some(alias) = ch.child_by_field_name("alias")
                {
                    s.imports.push(ImportBinding {
                        local_name: node_text(alias, s.source).to_owned(),
                        imported_name: None,
                        specifier: node_text(orig, s.source).trim().to_owned(),
                        is_namespace: true,
                        is_default: false,
                        name_start: alias.start_byte(),
                        name_end: alias.end_byte(),
                    });
                }
            }
            _ => {}
        }
    }
}

fn extract_import_from(s: &mut ExtractState<'_>, node: Node<'_>) {
    let Some(mod_node) = node.child_by_field_name("module_name") else {
        return;
    };
    let spec = node_text(mod_node, s.source).trim().to_owned();
    let mut c = node.walk();
    for ch in node.children(&mut c) {
        if ch == mod_node {
            continue;
        }
        match ch.kind() {
            "dotted_name" | "identifier" => {
                let name = node_text(ch, s.source).trim().to_owned();
                s.imports.push(ImportBinding {
                    local_name: name.clone(),
                    imported_name: Some(name.clone()),
                    specifier: spec.clone(),
                    is_namespace: false,
                    is_default: false,
                    name_start: ch.start_byte(),
                    name_end: ch.end_byte(),
                });
                if s.is_init_py {
                    s.re_exports.push(ReExport {
                        exported_name: Some(name.clone()),
                        original_name: Some(name),
                        specifier: spec.clone(),
                        is_local_spread: false,
                    });
                }
            }
            "aliased_import" => {
                if let Some(orig) = ch.child_by_field_name("name")
                    && let Some(alias) = ch.child_by_field_name("alias")
                {
                    let orig_name = node_text(orig, s.source).trim().to_owned();
                    let alias_name = node_text(alias, s.source).trim().to_owned();
                    s.imports.push(ImportBinding {
                        local_name: alias_name.clone(),
                        imported_name: Some(orig_name.clone()),
                        specifier: spec.clone(),
                        is_namespace: false,
                        is_default: false,
                        name_start: alias.start_byte(),
                        name_end: alias.end_byte(),
                    });
                    if s.is_init_py {
                        s.re_exports.push(ReExport {
                            exported_name: Some(alias_name),
                            original_name: Some(orig_name),
                            specifier: spec.clone(),
                            is_local_spread: false,
                        });
                    }
                }
            }
            "wildcard_import" if s.is_init_py => {
                s.re_exports.push(ReExport {
                    exported_name: None,
                    original_name: None,
                    specifier: spec.clone(),
                    is_local_spread: false,
                });
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::NavSymbolKind;
    use super::super::super::lang::Lang;
    use super::super::extract_file_analysis;

    #[test]
    fn extracts_python_init_reexports_and_class_methods() {
        let init = "from .client import ApiClient as Client\n";
        let a = extract_file_analysis(init, Lang::Python, true).unwrap();
        assert!(a.re_exports.iter().any(|r| {
            r.exported_name.as_deref() == Some("Client")
                && r.original_name.as_deref() == Some("ApiClient")
                && r.specifier == ".client"
        }));

        let cls = "MAX_RETRIES = 3\nclass Client:\n    def fetch(self): pass\n";
        let b = extract_file_analysis(cls, Lang::Python, false).unwrap();
        assert!(
            b.declarations
                .iter()
                .any(|d| d.name == "MAX_RETRIES" && d.kind == NavSymbolKind::Const)
        );
        assert!(
            b.declarations
                .iter()
                .any(|d| d.name == "fetch" && d.container.as_deref() == Some("Client"))
        );
    }
}

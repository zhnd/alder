//! Go AST extractor (imports, functions, receiver methods, structs/interfaces, locals).

use tree_sitter::Node;

use super::super::NavSymbolKind;
use super::super::model::ImportBinding;
use super::super::text::{node_text, unquote};
use super::ExtractState;

pub(super) fn walk(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    match node.kind() {
        "import_spec" => {
            if let Some(path_node) = node.child_by_field_name("path") {
                let spec = unquote(node_text(path_node, s.source));
                if !spec.is_empty() {
                    let alias_node = node.child_by_field_name("name");
                    let local = alias_node
                        .map(|a| node_text(a, s.source).to_owned())
                        .unwrap_or_else(|| spec.rsplit('/').next().unwrap_or(&spec).to_owned());
                    let target_node = alias_node.unwrap_or(path_node);
                    if local != "_" && local != "." {
                        s.imports.push(ImportBinding {
                            local_name: local,
                            imported_name: None,
                            specifier: spec,
                            is_namespace: true,
                            is_default: false,
                            name_start: target_node.start_byte(),
                            name_end: target_node.end_byte(),
                        });
                    }
                }
            }
            return;
        }
        "function_declaration" => {
            if let Some(name) = node.child_by_field_name("name") {
                let exp = is_exported(node_text(name, s.source));
                s.push_decl(name, NavSymbolKind::Function, None, exp, false, scope);
            }
            let fs = (node.start_byte(), node.end_byte());
            extract_params(s, node, fs);
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, None, true, fs, false);
            }
            return;
        }
        "method_declaration" => {
            let recv_type = node
                .child_by_field_name("receiver")
                .and_then(|r| extract_receiver_type(r, s.source));
            if let Some(name) = node.child_by_field_name("name") {
                let exp = is_exported(node_text(name, s.source));
                s.push_decl(
                    name,
                    NavSymbolKind::Method,
                    recv_type.as_deref(),
                    exp,
                    false,
                    scope,
                );
            }
            let fs = (node.start_byte(), node.end_byte());
            if let Some(recv) = node.child_by_field_name("receiver") {
                extract_param_list(s, recv, fs);
            }
            extract_params(s, node, fs);
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, recv_type.as_deref(), true, fs, false);
            }
            return;
        }
        "type_spec" => {
            if let Some(name) = node.child_by_field_name("name") {
                let t_name = node_text(name, s.source).to_owned();
                let exp = is_exported(&t_name);
                let ty = node.child_by_field_name("type");
                let kind = match ty.map(|t| t.kind()) {
                    Some("struct_type") => NavSymbolKind::Struct,
                    Some("interface_type") => NavSymbolKind::Interface,
                    _ => NavSymbolKind::Type,
                };
                s.push_decl(name, kind, None, exp, false, scope);
                if let Some(t) = ty {
                    s.walk_children(
                        t,
                        Some(&t_name),
                        false,
                        (t.start_byte(), t.end_byte()),
                        false,
                    );
                }
            }
            return;
        }
        "field_declaration" if container.is_some() => {
            let mut c = node.walk();
            for ch in node.children(&mut c) {
                if ch.kind() == "field_identifier" {
                    let exp = is_exported(node_text(ch, s.source));
                    s.push_decl(ch, NavSymbolKind::Field, container, exp, false, scope);
                }
            }
            return;
        }
        "method_elem" if container.is_some() => {
            if let Some(name) = node.child_by_field_name("name") {
                let exp = is_exported(node_text(name, s.source));
                s.push_decl(name, NavSymbolKind::Method, container, exp, false, scope);
            }
            return;
        }
        "const_spec" | "var_spec" => {
            let kind = if node.kind() == "const_spec" {
                NavSymbolKind::Const
            } else {
                NavSymbolKind::Variable
            };
            if let Some(name) = node.child_by_field_name("name") {
                let exp = !in_function && is_exported(node_text(name, s.source));
                s.push_decl(name, kind, container, exp, in_function, scope);
            }
            return;
        }
        "short_var_declaration" => {
            if let Some(lhs) = node.child_by_field_name("left") {
                let mut c = lhs.walk();
                for ch in lhs.children(&mut c) {
                    if ch.kind() == "identifier" {
                        s.push_decl(ch, NavSymbolKind::Variable, None, false, true, scope);
                    }
                }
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

fn extract_params(s: &mut ExtractState<'_>, fn_node: Node<'_>, fn_scope: (usize, usize)) {
    if let Some(params) = fn_node.child_by_field_name("parameters") {
        extract_param_list(s, params, fn_scope);
    }
}

fn extract_param_list(s: &mut ExtractState<'_>, list: Node<'_>, fn_scope: (usize, usize)) {
    let mut c = list.walk();
    for ch in list.children(&mut c) {
        if ch.kind() == "parameter_declaration" {
            let mut pc = ch.walk();
            for sub in ch.children(&mut pc) {
                if sub.kind() == "identifier" {
                    s.push_decl(sub, NavSymbolKind::Variable, None, false, true, fn_scope);
                }
            }
        }
    }
}

pub(super) fn extract_receiver_type(recv: Node<'_>, source: &str) -> Option<String> {
    let mut cursor = recv.walk();
    loop {
        if cursor.node().kind() == "type_identifier" {
            return Some(node_text(cursor.node(), source).to_owned());
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return None;
            }
        }
    }
}

fn is_exported(name: &str) -> bool {
    name.chars().next().is_some_and(|c| c.is_ascii_uppercase())
}

#[cfg(test)]
mod tests {
    use super::super::super::NavSymbolKind;
    use super::super::super::lang::Lang;
    use super::super::extract_file_analysis;

    #[test]
    fn extracts_go_receiver_methods_and_visibility() {
        let src = r#"
package srv
import alias "example.com/pkg/db"
type Server struct { Addr string }
func (s *Server) Handle() { local := 1; _ = local }
func internalHelper() {}
"#;
        let a = extract_file_analysis(src, Lang::Go, false).unwrap();
        assert!(
            a.imports
                .iter()
                .any(|i| i.local_name == "alias" && i.specifier == "example.com/pkg/db")
        );
        assert!(a.declarations.iter().any(|d| {
            d.name == "Handle"
                && d.kind == NavSymbolKind::Method
                && d.container.as_deref() == Some("Server")
                && d.exported
        }));
        assert!(
            a.declarations
                .iter()
                .any(|d| d.name == "internalHelper" && !d.exported)
        );
    }
}

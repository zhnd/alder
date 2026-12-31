//! C, C++, and Java AST extractors.

use tree_sitter::Node;

use super::super::NavSymbolKind;
use super::super::model::ImportBinding;
use super::super::text::{node_text, unquote};
use super::ExtractState;

pub(super) fn walk_c_cpp(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    match node.kind() {
        "preproc_include" => {
            if let Some(path_node) = node.child_by_field_name("path") {
                let spec = unquote(node_text(path_node, s.source));
                if !spec.is_empty() {
                    s.imports.push(ImportBinding {
                        local_name: spec.clone(),
                        imported_name: None,
                        specifier: spec,
                        is_namespace: true,
                        is_default: false,
                        name_start: path_node.start_byte(),
                        name_end: path_node.end_byte(),
                    });
                }
            }
            return;
        }
        "function_definition" => {
            if let Some(decl) = node.child_by_field_name("declarator")
                && let Some(id) = find_c_declarator_ident(decl)
            {
                let kind = if container.is_some() {
                    NavSymbolKind::Method
                } else {
                    NavSymbolKind::Function
                };
                s.push_decl(id, kind, container, true, false, scope);
            }
            let fs = (node.start_byte(), node.end_byte());
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fs, false);
            }
            return;
        }
        "class_specifier" | "struct_specifier" => {
            let c_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                let kind = if node.kind() == "class_specifier" {
                    NavSymbolKind::Class
                } else {
                    NavSymbolKind::Struct
                };
                s.push_decl(name, kind, container, true, false, scope);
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
        "enum_specifier" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(name, NavSymbolKind::Enum, container, true, false, scope);
            }
        }
        "type_definition" => {
            if let Some(decl) = node.child_by_field_name("declarator")
                && let Some(id) = find_c_declarator_ident(decl)
            {
                s.push_decl(id, NavSymbolKind::Type, container, true, false, scope);
            }
            return;
        }
        "preproc_def" | "preproc_function_def" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(name, NavSymbolKind::Const, container, true, false, scope);
            }
            return;
        }
        _ => {}
    }
    s.walk_children(node, container, in_function, scope, false);
}

pub(super) fn walk_java(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
) {
    match node.kind() {
        "import_declaration" => {
            let trimmed = node_text(node, s.source)
                .trim()
                .strip_prefix("import")
                .unwrap_or("")
                .trim();
            let raw = trimmed
                .strip_prefix("static")
                .unwrap_or(trimmed)
                .trim()
                .trim_end_matches(';')
                .trim();
            if !raw.is_empty() && !raw.ends_with(".*") {
                let local = raw.rsplit('.').next().unwrap_or(raw).to_owned();
                // Narrow byte span to the imported class identifier rather than the whole import statement
                let leaf = last_identifier_descendant(node).unwrap_or(node);
                s.imports.push(ImportBinding {
                    local_name: local.clone(),
                    imported_name: Some(local),
                    specifier: raw.to_owned(),
                    is_namespace: false,
                    is_default: false,
                    name_start: leaf.start_byte(),
                    name_end: leaf.end_byte(),
                });
            }
            return;
        }
        "class_declaration"
        | "interface_declaration"
        | "enum_declaration"
        | "record_declaration" => {
            let c_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                let kind = match node.kind() {
                    "interface_declaration" => NavSymbolKind::Interface,
                    "enum_declaration" => NavSymbolKind::Enum,
                    _ => NavSymbolKind::Class,
                };
                s.push_decl(name, kind, container, true, false, scope);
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
        "method_declaration" | "constructor_declaration" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(name, NavSymbolKind::Method, container, true, false, scope);
            }
            let fs = (node.start_byte(), node.end_byte());
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fs, false);
            }
            return;
        }
        "field_declaration" => {
            let mut c = node.walk();
            for ch in node.children(&mut c) {
                if ch.kind() == "variable_declarator"
                    && let Some(n) = ch.child_by_field_name("name")
                {
                    s.push_decl(n, NavSymbolKind::Field, container, true, false, scope);
                }
            }
            return;
        }
        "formal_parameter" => {
            if let Some(n) = node.child_by_field_name("name") {
                s.push_decl(n, NavSymbolKind::Variable, None, false, true, scope);
            }
            return;
        }
        "local_variable_declaration" => {
            let mut c = node.walk();
            for ch in node.children(&mut c) {
                if ch.kind() == "variable_declarator"
                    && let Some(n) = ch.child_by_field_name("name")
                {
                    s.push_decl(n, NavSymbolKind::Variable, None, false, true, scope);
                }
            }
            return;
        }
        _ => {}
    }
    s.walk_children(node, container, in_function, scope, false);
}

fn find_c_declarator_ident<'a>(node: Node<'a>) -> Option<Node<'a>> {
    if matches!(
        node.kind(),
        "identifier" | "field_identifier" | "type_identifier"
    ) {
        return Some(node);
    }
    if let Some(d) = node.child_by_field_name("declarator")
        && let Some(found) = find_c_declarator_ident(d)
    {
        return Some(found);
    }
    let mut c = node.walk();
    for ch in node.children(&mut c) {
        if let Some(found) = find_c_declarator_ident(ch) {
            return Some(found);
        }
    }
    None
}

fn last_identifier_descendant<'a>(node: Node<'a>) -> Option<Node<'a>> {
    let mut last = None;
    let mut cursor = node.walk();
    loop {
        if cursor.node().kind() == "identifier" {
            last = Some(cursor.node());
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return last;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::NavSymbolKind;
    use super::super::super::lang::Lang;
    use super::super::extract_file_analysis;

    #[test]
    fn java_import_span_targets_class_identifier_only() {
        let src = "import com.acme.Service;\npublic class App { void run() {} }\n";
        let a = extract_file_analysis(src, Lang::Java, false).unwrap();
        let imp = a
            .imports
            .iter()
            .find(|i| i.local_name == "Service")
            .unwrap();
        assert_eq!(&src[imp.name_start..imp.name_end], "Service");
        assert!(a.declarations.iter().any(|d| {
            d.name == "run"
                && d.container.as_deref() == Some("App")
                && d.kind == NavSymbolKind::Method
        }));
    }

    #[test]
    fn cpp_extracts_includes_classes_and_macros() {
        let src =
            "#include \"util.hpp\"\n#define VERSION 1\nstruct Node { int val; };\nvoid run() {}\n";
        let a = extract_file_analysis(src, Lang::Cpp, false).unwrap();
        assert!(a.imports.iter().any(|i| i.specifier == "util.hpp"));
        assert!(
            a.declarations
                .iter()
                .any(|d| d.name == "VERSION" && d.kind == NavSymbolKind::Const)
        );
        assert!(
            a.declarations
                .iter()
                .any(|d| d.name == "Node" && d.kind == NavSymbolKind::Struct)
        );
        assert!(
            a.declarations
                .iter()
                .any(|d| d.name == "run" && d.kind == NavSymbolKind::Function)
        );
    }
}

//! TypeScript / TSX / JavaScript AST extractor (declarations, ESM & CJS imports,
//! barrel re-exports, and top-level object member / spread extraction).

mod decls;
mod imports;

use tree_sitter::Node;

use self::decls::{extract_enum, extract_params, extract_variable, walk_named_body};
use self::imports::{extract_export, extract_import};
use super::super::NavSymbolKind;
use super::super::text::node_text;
use super::ExtractState;

pub(super) fn walk(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
    exported_parent: bool,
) {
    match node.kind() {
        "import_statement" => {
            extract_import(s, node);
            return;
        }
        "export_statement" => {
            extract_export(s, node, container, in_function, scope);
            return;
        }
        "function_declaration" | "generator_function_declaration" | "function_signature" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Function,
                    container,
                    exported_parent,
                    in_function,
                    scope,
                );
            }
            let fn_scope = (node.start_byte(), node.end_byte());
            extract_params(s, node, fn_scope);
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fn_scope, false);
            }
            return;
        }
        "class_declaration" | "abstract_class_declaration" => {
            walk_named_body(
                s,
                node,
                NavSymbolKind::Class,
                container,
                in_function,
                scope,
                exported_parent,
            );
            return;
        }
        "interface_declaration" => {
            walk_named_body(
                s,
                node,
                NavSymbolKind::Interface,
                container,
                in_function,
                scope,
                exported_parent,
            );
            return;
        }
        "type_alias_declaration" => {
            let ty_name = node
                .child_by_field_name("name")
                .map(|n| node_text(n, s.source).to_owned());
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Type,
                    container,
                    exported_parent,
                    in_function,
                    scope,
                );
            }
            if let Some(val) = node.child_by_field_name("value") {
                s.walk_children(
                    val,
                    ty_name.as_deref(),
                    false,
                    (node.start_byte(), node.end_byte()),
                    exported_parent,
                );
            }
            return;
        }
        "enum_declaration" => {
            extract_enum(s, node, container, in_function, scope, exported_parent);
            return;
        }
        "internal_module" | "module" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Module,
                    container,
                    exported_parent,
                    in_function,
                    scope,
                );
            }
        }
        "method_definition" | "method_signature" | "abstract_method_signature" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Method,
                    container,
                    exported_parent || container.is_some(),
                    false,
                    scope,
                );
            }
            let fn_scope = (node.start_byte(), node.end_byte());
            extract_params(s, node, fn_scope);
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fn_scope, false);
            }
            return;
        }
        "public_field_definition" | "property_signature" => {
            if let Some(name) = node.child_by_field_name("name") {
                s.push_decl(
                    name,
                    NavSymbolKind::Field,
                    container,
                    exported_parent || container.is_some(),
                    false,
                    scope,
                );
            }
            return;
        }
        "variable_declarator" => {
            extract_variable(s, node, container, in_function, scope, exported_parent);
            return;
        }
        "arrow_function" | "function_expression" => {
            let fn_scope = (node.start_byte(), node.end_byte());
            extract_params(s, node, fn_scope);
            if let Some(body) = node.child_by_field_name("body") {
                s.walk_children(body, container, true, fn_scope, false);
            }
            return;
        }
        "statement_block" => {
            let blk_scope = (node.start_byte(), node.end_byte());
            s.walk_children(node, container, in_function, blk_scope, false);
            return;
        }
        _ => {}
    }

    s.walk_children(node, container, in_function, scope, exported_parent);
}

#[cfg(test)]
mod tests {
    use super::super::super::NavSymbolKind;
    use super::super::super::lang::Lang;
    use super::super::extract_file_analysis;

    #[test]
    fn extracts_ts_imports_reexports_and_object_spread() {
        let src = r#"
import DefaultThing, { foo as bar } from "./dep";
import * as ns from "./ns";
export * from "./wild";
export { a as b } from "./re";
const localOnly = 1;
export { localOnly };
export const api = { ...ns, ping: () => 1 };
"#;
        let a = extract_file_analysis(src, Lang::TypeScript, false).unwrap();
        assert!(
            a.imports
                .iter()
                .any(|i| i.local_name == "DefaultThing" && i.is_default)
        );
        assert!(
            a.imports
                .iter()
                .any(|i| i.local_name == "bar" && i.imported_name.as_deref() == Some("foo"))
        );
        assert!(
            a.imports
                .iter()
                .any(|i| i.local_name == "ns" && i.is_namespace)
        );
        assert!(
            a.re_exports
                .iter()
                .any(|r| r.exported_name.is_none() && r.specifier == "./wild")
        );
        assert!(
            a.re_exports
                .iter()
                .any(|r| r.exported_name.as_deref() == Some("b")
                    && r.original_name.as_deref() == Some("a"))
        );
        assert!(
            a.re_exports
                .iter()
                .any(|r| r.is_local_spread && r.specifier == "ns")
        );
        assert!(
            a.declarations
                .iter()
                .any(|d| d.name == "localOnly" && d.exported)
        );
        assert!(a.declarations.iter().any(|d| d.name == "ping"
            && d.container.as_deref() == Some("api")
            && d.kind == NavSymbolKind::Method));
    }
}

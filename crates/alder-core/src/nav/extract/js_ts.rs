//! TypeScript / TSX / JavaScript AST extractor (declarations, ESM & CJS imports,
//! barrel re-exports, and top-level object member / spread extraction).

use tree_sitter::Node;

use super::super::NavSymbolKind;
use super::super::model::{ImportBinding, ReExport};
use super::super::text::{is_identifier_like, is_string_literal_kind, node_text, unquote};
use super::{ExtractState, first_child_of_kind};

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

fn walk_named_body(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    kind: NavSymbolKind,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
    exported_parent: bool,
) {
    let owned = node
        .child_by_field_name("name")
        .map(|n| node_text(n, s.source).to_owned());
    if let Some(name) = node.child_by_field_name("name") {
        s.push_decl(name, kind, container, exported_parent, in_function, scope);
    }
    if let Some(body) = node.child_by_field_name("body") {
        s.walk_children(
            body,
            owned.as_deref(),
            false,
            (node.start_byte(), node.end_byte()),
            exported_parent,
        );
    }
}

fn extract_enum(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
    exported_parent: bool,
) {
    let en_name = node
        .child_by_field_name("name")
        .map(|n| node_text(n, s.source).to_owned());
    if let Some(name) = node.child_by_field_name("name") {
        s.push_decl(
            name,
            NavSymbolKind::Enum,
            container,
            exported_parent,
            in_function,
            scope,
        );
    }
    let Some(body) = node.child_by_field_name("body") else {
        return;
    };
    let bs = (body.start_byte(), body.end_byte());
    let mut c = body.walk();
    for ch in body.children(&mut c) {
        let member = if ch.kind() == "enum_assignment" {
            ch.child_by_field_name("name")
        } else if ch.kind() == "property_identifier" {
            Some(ch)
        } else {
            None
        };
        if let Some(n) = member {
            s.push_decl(
                n,
                NavSymbolKind::Field,
                en_name.as_deref(),
                exported_parent,
                false,
                bs,
            );
        }
    }
}

fn extract_variable(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    container: Option<&str>,
    in_function: bool,
    scope: (usize, usize),
    exported_parent: bool,
) {
    let value = node.child_by_field_name("value");
    if let Some(val) = value
        && let Some(req_spec) = extract_require_specifier(val, s.source)
        && let Some(name_node) = node.child_by_field_name("name")
    {
        extract_cjs_binding(s, name_node, &req_spec);
    }

    let is_fn_val = value.is_some_and(|v| {
        matches!(v.kind(), "arrow_function" | "function_expression")
            || (v.kind() == "call_expression"
                && v.child_by_field_name("function").is_some_and(|f| {
                    matches!(node_text(f, s.source).trim(), "memo" | "forwardRef")
                }))
    });
    let kind = if is_fn_val {
        NavSymbolKind::Function
    } else if in_function {
        NavSymbolKind::Variable
    } else {
        NavSymbolKind::Const
    };

    let mut obj_owner: Option<String> = None;
    if let Some(name_node) = node.child_by_field_name("name") {
        if name_node.kind() == "identifier" {
            obj_owner = Some(node_text(name_node, s.source).to_owned());
            s.push_decl(
                name_node,
                kind,
                container,
                exported_parent,
                in_function,
                scope,
            );
        } else {
            collect_pattern_idents(
                s,
                name_node,
                kind,
                container,
                exported_parent,
                in_function,
                scope,
            );
        }
    }

    let Some(val) = value else {
        return;
    };
    if !in_function
        && let Some(owner) = obj_owner.as_deref()
        && let Some(obj_node) = unwrap_object_literal(val)
    {
        extract_object_members(s, obj_node, owner, exported_parent);
    }
    if matches!(val.kind(), "arrow_function" | "function_expression") {
        let val_scope = (val.start_byte(), val.end_byte());
        extract_params(s, val, val_scope);
        if let Some(body) = val.child_by_field_name("body") {
            s.walk_children(body, container, true, val_scope, false);
        }
    } else {
        s.walk(val, container, in_function, scope, false);
    }
}

fn extract_object_members(s: &mut ExtractState<'_>, obj: Node<'_>, owner: &str, exported: bool) {
    let obj_scope = (obj.start_byte(), obj.end_byte());
    let mut c = obj.walk();
    for ch in obj.children(&mut c) {
        match ch.kind() {
            "pair" => {
                if let Some(key) = ch.child_by_field_name("key")
                    && is_identifier_like(key)
                {
                    let is_fn = ch.child_by_field_name("value").is_some_and(|v| {
                        matches!(v.kind(), "arrow_function" | "function_expression")
                    });
                    s.push_decl(
                        key,
                        if is_fn {
                            NavSymbolKind::Method
                        } else {
                            NavSymbolKind::Field
                        },
                        Some(owner),
                        exported,
                        false,
                        obj_scope,
                    );
                }
            }
            "shorthand_property_identifier" => {
                s.push_decl(
                    ch,
                    NavSymbolKind::Field,
                    Some(owner),
                    exported,
                    false,
                    obj_scope,
                );
            }
            "method_definition" => {
                if let Some(name) = ch.child_by_field_name("name") {
                    s.push_decl(
                        name,
                        NavSymbolKind::Method,
                        Some(owner),
                        exported,
                        false,
                        obj_scope,
                    );
                }
            }
            "spread_element" if exported => {
                let mut sc = ch.walk();
                for sub in ch.children(&mut sc) {
                    if sub.kind() == "identifier" {
                        let target = node_text(sub, s.source).trim();
                        if !target.is_empty() {
                            s.re_exports.push(ReExport {
                                exported_name: None,
                                original_name: None,
                                specifier: target.to_owned(),
                                is_local_spread: true,
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn extract_params(s: &mut ExtractState<'_>, fn_node: Node<'_>, fn_scope: (usize, usize)) {
    if let Some(params) = fn_node.child_by_field_name("parameters") {
        let mut c = params.walk();
        for ch in params.children(&mut c) {
            match ch.kind() {
                "required_parameter" | "optional_parameter" => {
                    if let Some(pat) = ch.child_by_field_name("pattern") {
                        collect_pattern_idents(
                            s,
                            pat,
                            NavSymbolKind::Variable,
                            None,
                            false,
                            true,
                            fn_scope,
                        );
                    }
                }
                "identifier" | "object_pattern" | "array_pattern" | "assignment_pattern"
                | "rest_pattern" => {
                    collect_pattern_idents(
                        s,
                        ch,
                        NavSymbolKind::Variable,
                        None,
                        false,
                        true,
                        fn_scope,
                    );
                }
                _ => {}
            }
        }
    } else if let Some(single) = fn_node.child_by_field_name("parameter") {
        collect_pattern_idents(
            s,
            single,
            NavSymbolKind::Variable,
            None,
            false,
            true,
            fn_scope,
        );
    }
}

fn collect_pattern_idents(
    s: &mut ExtractState<'_>,
    node: Node<'_>,
    kind: NavSymbolKind,
    container: Option<&str>,
    exported: bool,
    is_local: bool,
    scope: (usize, usize),
) {
    match node.kind() {
        "identifier" | "shorthand_property_identifier_pattern" => {
            s.push_decl(node, kind, container, exported, is_local, scope);
        }
        "pair_pattern" => {
            if let Some(val) = node.child_by_field_name("value") {
                collect_pattern_idents(s, val, kind, container, exported, is_local, scope);
            }
        }
        "assignment_pattern" => {
            if let Some(left) = node.child_by_field_name("left") {
                collect_pattern_idents(s, left, kind, container, exported, is_local, scope);
            }
        }
        _ => {
            let mut c = node.walk();
            for ch in node.children(&mut c) {
                if matches!(
                    ch.kind(),
                    "identifier"
                        | "shorthand_property_identifier_pattern"
                        | "pair_pattern"
                        | "assignment_pattern"
                        | "rest_pattern"
                        | "object_pattern"
                        | "array_pattern"
                ) {
                    collect_pattern_idents(s, ch, kind, container, exported, is_local, scope);
                }
            }
        }
    }
}

fn extract_import(s: &mut ExtractState<'_>, node: Node<'_>) {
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

fn extract_cjs_binding(s: &mut ExtractState<'_>, name_node: Node<'_>, specifier: &str) {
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

fn extract_export(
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

fn extract_require_specifier(val: Node<'_>, source: &str) -> Option<String> {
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

fn unwrap_object_literal<'a>(node: Node<'a>) -> Option<Node<'a>> {
    match node.kind() {
        "object" => Some(node),
        "as_expression" | "satisfies_expression" | "parenthesized_expression" => {
            let mut c = node.walk();
            node.children(&mut c).find_map(unwrap_object_literal)
        }
        _ => None,
    }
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

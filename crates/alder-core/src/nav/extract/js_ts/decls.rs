//! Declaration, enum, variable, object-literal member/spread, and destructuring
//! parameter extractors for TypeScript / TSX / JavaScript.

use tree_sitter::Node;

use super::super::super::NavSymbolKind;
use super::super::super::model::ReExport;
use super::super::super::text::{is_identifier_like, node_text};
use super::super::ExtractState;
use super::imports::{extract_cjs_binding, extract_require_specifier};

pub(super) fn walk_named_body(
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

pub(super) fn extract_enum(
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

pub(super) fn extract_variable(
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

pub(super) fn extract_params(
    s: &mut ExtractState<'_>,
    fn_node: Node<'_>,
    fn_scope: (usize, usize),
) {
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

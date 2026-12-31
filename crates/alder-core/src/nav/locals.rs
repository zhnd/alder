//! Lightweight Tree-sitter local variable & parameter binding resolution.
//!
//! Resolves `⌘+Click` on variables/parameters to their declaration within the
//! enclosing lexical scope chain (across TS/JS, Rust, Python, Go, C/C++, Java)
//! and scopes `⌥+Click` Find References strictly to the enclosing block for locals.

use std::ops::Range;

use tree_sitter::{Node, Tree};

use super::NavSymbolKind;
use super::lang::{Lang, clip_line, is_identifier};

#[derive(Debug, Clone)]
pub(super) struct LocalDecl {
    pub kind: NavSymbolKind,
    /// 1-based line number.
    pub line: u64,
    /// 0-based UTF-16 start/end columns.
    pub col: u32,
    pub end_col: u32,
    pub name_range: Range<usize>,
    /// Enclosing scope byte range (function/block/arm/file).
    pub scope_range: Range<usize>,
    /// True for function/block/loop locals and parameters; false for file-level variables.
    pub is_local: bool,
    pub text: String,
}

/// Find the innermost declaration of `name` visible at `cursor_byte` in `tree`.
pub(super) fn find_local_decl(
    tree: &Tree,
    source: &str,
    lang: Lang,
    name: &str,
    cursor_byte: usize,
) -> Option<LocalDecl> {
    let root = tree.root_node();
    let probe = if cursor_byte > 0 && cursor_byte >= source.len() {
        cursor_byte - 1
    } else {
        cursor_byte
    };
    let leaf = root.descendant_for_byte_range(probe, probe)?;

    // Collect enclosing scope chain from innermost to outermost (ending at root).
    let mut scopes = Vec::new();
    let mut cur = Some(leaf);
    while let Some(n) = cur {
        if is_scope_node(n, lang) || n.parent().is_none() {
            scopes.push(n);
        }
        cur = n.parent();
    }

    for scope in scopes {
        let is_root = scope.parent().is_none();
        let mut bindings = Vec::new();
        collect_scope_bindings(scope, source, lang, &mut bindings);

        // 1. Cursor directly on a binding identifier in this scope
        if let Some((ident, _stmt_range)) = bindings.iter().find(|(n, _)| {
            n.start_byte() <= cursor_byte
                && cursor_byte <= n.end_byte()
                && source.get(n.byte_range()) == Some(name)
        }) {
            return Some(build_decl(*ident, scope, source, !is_root));
        }

        // 2. Nearest preceding binding in this scope (skipping a statement's own RHS initializer
        //    so `let x = x + 1` resolves the RHS `x` to an outer `x` when present).
        let mut best: Option<Node<'_>> = None;
        for (ident, stmt_range) in &bindings {
            if source.get(ident.byte_range()) != Some(name) {
                continue;
            }
            if ident.start_byte() > cursor_byte {
                continue;
            }
            let in_own_init = stmt_range.start <= cursor_byte
                && cursor_byte < stmt_range.end
                && cursor_byte > ident.end_byte();
            if in_own_init && !is_loop_or_header_scope(scope) {
                continue;
            }
            best = Some(*ident);
        }
        if let Some(ident) = best {
            return Some(build_decl(ident, scope, source, !is_root));
        }
    }
    None
}

fn build_decl(ident: Node<'_>, scope: Node<'_>, source: &str, is_local: bool) -> LocalDecl {
    let start = ident.start_position();
    let line_1based = start.row as u64 + 1;
    let line_start = source[..ident.start_byte()]
        .rfind('\n')
        .map_or(0, |i| i + 1);
    let line_end = source[ident.start_byte()..]
        .find('\n')
        .map_or(source.len(), |i| ident.start_byte() + i);
    let line_text = &source[line_start..line_end];
    let col = source[line_start..ident.start_byte()]
        .encode_utf16()
        .count() as u32;
    let end_col = col + source[ident.byte_range()].encode_utf16().count() as u32;

    LocalDecl {
        kind: if is_local {
            NavSymbolKind::Variable
        } else {
            NavSymbolKind::Const
        },
        line: line_1based,
        col,
        end_col,
        name_range: ident.byte_range(),
        scope_range: scope.byte_range(),
        is_local,
        text: clip_line(line_text),
    }
}

fn is_scope_node(node: Node<'_>, lang: Lang) -> bool {
    let k = node.kind();
    if lang == Lang::Python {
        return matches!(
            k,
            "function_definition"
                | "lambda"
                | "class_definition"
                | "list_comprehension"
                | "dictionary_comprehension"
                | "set_comprehension"
                | "generator_expression"
        );
    }
    matches!(
        k,
        "block"
            | "statement_block"
            | "compound_statement"
            | "function_declaration"
            | "function_expression"
            | "arrow_function"
            | "generator_function"
            | "generator_function_declaration"
            | "method_definition"
            | "function_item"
            | "closure_expression"
            | "function_definition"
            | "method_declaration"
            | "constructor_declaration"
            | "func_literal"
            | "for_statement"
            | "for_in_statement"
            | "for_expression"
            | "for_range_loop"
            | "enhanced_for_statement"
            | "while_expression"
            | "if_expression"
            | "match_arm"
            | "catch_clause"
            | "lambda_expression"
    )
}

fn is_loop_or_header_scope(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "for_statement"
            | "for_in_statement"
            | "for_expression"
            | "for_range_loop"
            | "enhanced_for_statement"
            | "while_expression"
            | "if_expression"
            | "match_arm"
            | "catch_clause"
            | "function_declaration"
            | "function_expression"
            | "arrow_function"
            | "method_definition"
            | "function_item"
            | "closure_expression"
            | "function_definition"
            | "method_declaration"
            | "constructor_declaration"
            | "func_literal"
            | "lambda"
            | "lambda_expression"
    )
}

/// Collect `(ident_node, declaring_stmt_range)` directly owned by `scope` without
/// recursing into nested inner scopes.
fn collect_scope_bindings<'a>(
    scope: Node<'a>,
    source: &str,
    lang: Lang,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    // 1. Header bindings on the scope node itself (params, receivers, loop/catch/match patterns)
    for field in [
        "parameters",
        "parameter",
        "receiver",
        "pattern",
        "left",
        "name",
    ] {
        if let Some(child) = scope.child_by_field_name(field) {
            if field == "name" && scope.kind() != "enhanced_for_statement" {
                continue;
            }
            if field == "left" && !matches!(scope.kind(), "for_in_statement" | "for_statement") {
                continue;
            }
            if field == "parameters" || field == "parameter" || field == "receiver" {
                extract_param_idents(child, source, scope.byte_range(), out);
            } else {
                extract_pattern_idents(child, source, scope.byte_range(), out);
            }
        }
    }

    // Rust `if let Pat = expr` / `while let Pat = expr` condition bindings
    if let Some(cond) = scope.child_by_field_name("condition")
        && cond.kind() == "let_condition"
        && let Some(pat) = cond.child_by_field_name("pattern")
    {
        extract_pattern_idents(pat, source, cond.byte_range(), out);
    }

    // C/C++ function_definition declarator contains parameter_list
    if matches!(lang, Lang::C | Lang::Cpp)
        && scope.kind() == "function_definition"
        && let Some(decl) = scope.child_by_field_name("declarator")
    {
        extract_c_func_params(decl, source, scope.byte_range(), out);
    }

    // 2. Direct statements inside this scope (or inside Python's `block` body)
    let body = if lang == Lang::Python && scope.parent().is_some() {
        scope.child_by_field_name("body").unwrap_or(scope)
    } else {
        scope
    };
    collect_statements(body, source, lang, out);
}

fn collect_statements<'a>(
    container: Node<'a>,
    source: &str,
    lang: Lang,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    let mut cursor = container.walk();
    for child in container.children(&mut cursor) {
        let k = child.kind();
        let stmt_range = child.byte_range();
        match k {
            // Go wraps block statements in `statement_list`
            "statement_list" => {
                collect_statements(child, source, lang, out);
            }
            // JS/TS: `const x = ...`, `let { a } = ...`, `var y = ...`, `export const ...`
            "lexical_declaration" | "variable_declaration" => {
                collect_declarators(child, source, stmt_range, out);
            }
            "export_statement" => {
                if let Some(decl) = child.child_by_field_name("declaration")
                    && matches!(decl.kind(), "lexical_declaration" | "variable_declaration")
                {
                    collect_declarators(decl, source, stmt_range, out);
                }
            }
            // Rust: `let x = ...;`, `const X: ...;`, `static S: ...;`
            "let_declaration" => {
                if let Some(pat) = child.child_by_field_name("pattern") {
                    extract_pattern_idents(pat, source, stmt_range, out);
                }
            }
            "const_item" | "static_item" => {
                if let Some(name) = child.child_by_field_name("name") {
                    push_ident(name, source, stmt_range, out);
                }
            }
            // Go: `x := 1`, `var x = 1`, `const x = 1`, `for k, v := range ...`
            "short_var_declaration" | "range_clause" => {
                if let Some(left) = child.child_by_field_name("left") {
                    extract_pattern_idents(left, source, stmt_range, out);
                }
            }
            "var_declaration" | "const_declaration" => {
                let mut c = child.walk();
                for spec in child.children(&mut c) {
                    if matches!(spec.kind(), "var_spec" | "const_spec")
                        && let Some(name) = spec.child_by_field_name("name")
                    {
                        push_ident(name, source, spec.byte_range(), out);
                    }
                }
            }
            // Python: `x = 1`, `for x in ...:`, `with ... as f:`, `if/try` (same function scope)
            "expression_statement" if lang == Lang::Python => {
                if let Some(expr) = child.named_child(0)
                    && expr.kind() == "assignment"
                    && let Some(left) = expr.child_by_field_name("left")
                {
                    extract_pattern_idents(left, source, stmt_range, out);
                }
            }
            "for_statement" if lang == Lang::Python => {
                if let Some(left) = child.child_by_field_name("left") {
                    extract_pattern_idents(left, source, stmt_range, out);
                }
                if let Some(b) = child.child_by_field_name("body") {
                    collect_statements(b, source, lang, out);
                }
            }
            "with_statement" if lang == Lang::Python => {
                collect_python_as_patterns(child, source, stmt_range, out);
                if let Some(b) = child.child_by_field_name("body") {
                    collect_statements(b, source, lang, out);
                }
            }
            "if_statement" | "while_statement" | "try_statement" | "except_clause"
            | "else_clause" | "elif_clause" | "finally_clause"
                if lang == Lang::Python =>
            {
                if k == "except_clause" {
                    collect_python_as_patterns(child, source, stmt_range, out);
                }
                let mut c = child.walk();
                for sub in child.children(&mut c) {
                    if sub.kind() == "block"
                        || matches!(
                            sub.kind(),
                            "except_clause" | "else_clause" | "elif_clause" | "finally_clause"
                        )
                    {
                        collect_statements(sub, source, lang, out);
                    }
                }
            }
            // C/C++/Java variable declarations
            "declaration" | "local_variable_declaration" => {
                collect_declarators(child, source, stmt_range, out);
            }
            // Go/C `for` initializer (`for i := 0; ...`, `for (int i = 0; ...)`)
            "for_clause" => {
                if let Some(init) = child.child_by_field_name("initializer")
                    && init.kind() == "short_var_declaration"
                    && let Some(left) = init.child_by_field_name("left")
                {
                    extract_pattern_idents(left, source, init.byte_range(), out);
                }
            }
            _ => {}
        }
    }
}

fn collect_declarators<'a>(
    decl: Node<'a>,
    source: &str,
    stmt_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    let mut cursor = decl.walk();
    for child in decl.children(&mut cursor) {
        match child.kind() {
            "variable_declarator" => {
                if let Some(name) = child.child_by_field_name("name") {
                    extract_pattern_idents(name, source, stmt_range.clone(), out);
                }
            }
            "init_declarator" => {
                if let Some(d) = child.child_by_field_name("declarator") {
                    extract_c_declarator_ident(d, source, stmt_range.clone(), out);
                }
            }
            "identifier" | "pointer_declarator" | "array_declarator" | "reference_declarator" => {
                extract_c_declarator_ident(child, source, stmt_range.clone(), out);
            }
            _ => {}
        }
    }
}

fn collect_python_as_patterns<'a>(
    node: Node<'a>,
    source: &str,
    stmt_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.kind() == "as_pattern" {
            if let Some(alias) = child.child_by_field_name("alias") {
                extract_pattern_idents(alias, source, stmt_range.clone(), out);
            }
        } else if matches!(child.kind(), "with_clause" | "with_item") {
            collect_python_as_patterns(child, source, stmt_range.clone(), out);
        }
    }
}

fn extract_param_idents<'a>(
    node: Node<'a>,
    source: &str,
    scope_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    match node.kind() {
        "identifier" | "shorthand_field_identifier_pattern" => {
            push_ident(node, source, scope_range, out);
        }
        "required_parameter" | "optional_parameter" | "parameter" => {
            if let Some(pat) = node.child_by_field_name("pattern") {
                extract_pattern_idents(pat, source, scope_range, out);
            }
        }
        "parameter_declaration" | "variadic_parameter_declaration" | "formal_parameter" => {
            if let Some(name) = node.child_by_field_name("name") {
                push_ident(name, source, scope_range, out);
            } else if let Some(d) = node.child_by_field_name("declarator") {
                extract_c_declarator_ident(d, source, scope_range, out);
            }
        }
        "typed_parameter" | "default_parameter" | "typed_default_parameter" => {
            if let Some(name) = node
                .child_by_field_name("name")
                .or_else(|| node.named_child(0))
            {
                extract_pattern_idents(name, source, scope_range, out);
            }
        }
        "list_splat_pattern" | "dictionary_splat_pattern" => {
            if let Some(inner) = node.named_child(0) {
                push_ident(inner, source, scope_range, out);
            }
        }
        "type_annotation" | "type_identifier" | "primitive_type" | "generic_type" => {}
        _ => {
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                extract_param_idents(child, source, scope_range.clone(), out);
            }
        }
    }
}

fn extract_c_func_params<'a>(
    node: Node<'a>,
    source: &str,
    scope_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    if node.kind() == "parameter_list" {
        extract_param_idents(node, source, scope_range, out);
        return;
    }
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        extract_c_func_params(child, source, scope_range.clone(), out);
    }
}

fn extract_c_declarator_ident<'a>(
    node: Node<'a>,
    source: &str,
    stmt_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    if node.kind() == "identifier" {
        push_ident(node, source, stmt_range, out);
        return;
    }
    if let Some(inner) = node.child_by_field_name("declarator") {
        extract_c_declarator_ident(inner, source, stmt_range, out);
    }
}

fn extract_pattern_idents<'a>(
    node: Node<'a>,
    source: &str,
    stmt_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    match node.kind() {
        "identifier"
        | "shorthand_property_identifier_pattern"
        | "shorthand_field_identifier_pattern" => {
            push_ident(node, source, stmt_range, out);
        }
        // JS/TS `{ key: localVal }` -> only `value` binds a variable
        "pair_pattern" => {
            if let Some(val) = node.child_by_field_name("value") {
                extract_pattern_idents(val, source, stmt_range, out);
            }
        }
        // JS/TS `a = defaultExpr` -> only `left` binds a variable
        "assignment_pattern" => {
            if let Some(left) = node.child_by_field_name("left") {
                extract_pattern_idents(left, source, stmt_range, out);
            }
        }
        // Rust `Foo { field: local }` -> only `pattern` binds; `Foo { field }` uses shorthand above
        "field_pattern" => {
            if let Some(pat) = node.child_by_field_name("pattern") {
                extract_pattern_idents(pat, source, stmt_range, out);
            }
        }
        // Rust `path::Type(inner)` -> skip type path, walk tuple fields
        "tuple_struct_pattern" | "struct_pattern" => {
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                if !matches!(
                    child.kind(),
                    "identifier" | "scoped_identifier" | "type_identifier"
                ) {
                    extract_pattern_idents(child, source, stmt_range.clone(), out);
                }
            }
        }
        // Skip types, literals, member expressions (`self.x = 1` is not a local binding)
        "type_annotation" | "type_identifier" | "member_expression" | "attribute" | "subscript"
        | "field_expression" => {}
        _ => {
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                extract_pattern_idents(child, source, stmt_range.clone(), out);
            }
        }
    }
}

fn push_ident<'a>(
    node: Node<'a>,
    source: &str,
    stmt_range: Range<usize>,
    out: &mut Vec<(Node<'a>, Range<usize>)>,
) {
    if let Some(text) = source.get(node.byte_range())
        && text != "_"
        && is_identifier(text)
    {
        out.push((node, stmt_range));
    }
}

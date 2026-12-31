//! Zero-allocation AST occurrence scanner with comment/string exclusion
//! and local variable shadowing filtering.

use std::collections::HashSet;

use tree_sitter::Node;

use super::ReferenceKind;
use super::lang::ParsedFile;
use super::model::{AstOccurrence, FileAnalysis};
use super::text::{
    byte_to_line_col_utf16, clipped_line_text, is_comment_node, is_identifier_like,
    is_string_literal_kind, node_text,
};

/// Scan a pre-parsed file for AST-verified occurrences of `names`.
///
/// - Uses zero-allocation `TreeCursor` traversal (no per-node `Vec` allocations).
/// - Skips every comment and string literal subtree.
/// - When `skip_local_shadows` is true (cross-file reference lookup for a module/top-level symbol),
///   skips occurrences inside inner local scopes where a local variable or parameter shadows that name.
pub fn find_occurrences_parsed(
    file: &ParsedFile<'_>,
    analysis: &FileAnalysis,
    names: &[&str],
    scope_bytes: Option<(usize, usize)>,
    skip_local_shadows: bool,
) -> Vec<AstOccurrence> {
    if names.is_empty() {
        return Vec::new();
    }

    let decl_spans: HashSet<(usize, usize)> = analysis
        .declarations
        .iter()
        .map(|d| (d.name_start, d.name_end))
        .collect();

    let name_set: HashSet<&str> = names.iter().copied().collect();

    // Pre-collect local shadowing scopes for the requested names so inner locals
    // (`function f() { const foo = 1; foo(); }`) do not pollute cross-file references.
    let shadow_ranges: Vec<(String, usize, usize)> = if skip_local_shadows {
        analysis
            .declarations
            .iter()
            .filter(|d| d.is_local && name_set.contains(d.name.as_str()))
            .map(|d| (d.name.clone(), d.scope_start, d.scope_end))
            .collect()
    } else {
        Vec::new()
    };

    let mut out = Vec::new();
    let mut cursor = file.tree.root_node().walk();

    loop {
        let node = cursor.node();
        let outside_scope =
            scope_bytes.is_some_and(|(lo, hi)| node.end_byte() <= lo || node.start_byte() >= hi);
        let skip = outside_scope || is_comment_node(node) || is_string_literal_kind(node.kind());

        if !skip {
            if node.child_count() == 0 {
                if is_identifier_like(node) {
                    let text = node_text(node, file.source);
                    if name_set.contains(text) {
                        let start = node.start_byte();
                        let end = node.end_byte();
                        let shadowed = !shadow_ranges.is_empty()
                            && shadow_ranges
                                .iter()
                                .any(|(n, lo, hi)| n == text && start >= *lo && end <= *hi);
                        if !shadowed {
                            let kind = if decl_spans.contains(&(start, end)) {
                                ReferenceKind::Definition
                            } else if is_inside_import_node(node) {
                                ReferenceKind::Import
                            } else {
                                ReferenceKind::Reference
                            };
                            let (line, col) =
                                byte_to_line_col_utf16(file.source, &file.starts, start);
                            let (_, end_col) =
                                byte_to_line_col_utf16(file.source, &file.starts, end);
                            out.push(AstOccurrence {
                                line,
                                col,
                                end_col,
                                text: clipped_line_text(file.source, &file.starts, line),
                                kind,
                            });
                        }
                    }
                }
            } else if cursor.goto_first_child() {
                continue;
            }
        }

        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return out;
            }
        }
    }
}

fn is_inside_import_node(mut node: Node<'_>) -> bool {
    while let Some(p) = node.parent() {
        if matches!(
            p.kind(),
            "import_statement"
                | "import_declaration"
                | "import_from_statement"
                | "use_declaration"
                | "export_clause"
                | "preproc_include"
        ) {
            return true;
        }
        node = p;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::super::extract::analyze_parsed;
    use super::super::lang::Lang;
    use super::*;

    #[test]
    fn skips_comments_strings_and_shadowed_local_bindings() {
        let src = r#"
// compute in comment
import { compute } from "./math";
const label = "compute in string";
const top = compute(1);
function inner() {
  const compute = () => 0;
  return compute();
}
"#;
        let pf = ParsedFile::parse(src, Lang::TypeScript, false).unwrap();
        let analysis = analyze_parsed(&pf);
        let hits = find_occurrences_parsed(&pf, &analysis, &["compute"], None, true);
        let lines: Vec<(u64, ReferenceKind)> = hits.iter().map(|h| (h.line, h.kind)).collect();
        // Only line 3 (import) and line 5 (top-level call) — comments, strings, and shadowed inner() are excluded!
        assert_eq!(
            lines,
            vec![(3, ReferenceKind::Import), (5, ReferenceKind::Reference)]
        );
    }
}

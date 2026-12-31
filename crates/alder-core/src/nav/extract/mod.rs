//! Per-language Tree-sitter AST extractors emitting unified `FileAnalysis`.

mod c_java;
mod go;
mod js_ts;
mod python;
mod rust;

use std::collections::HashSet;

use tree_sitter::Node;

use super::NavSymbolKind;
use super::lang::{Lang, ParsedFile};
use super::model::{DeclInfo, FileAnalysis, ImportBinding, ReExport};
use super::text::{byte_to_line_col_utf16, clipped_line_text, node_text};

/// Extract declarations, imports, and re-exports from a pre-parsed file in a single pass.
pub fn analyze_parsed(file: &ParsedFile<'_>) -> FileAnalysis {
    let mut state = ExtractState {
        source: file.source,
        starts: &file.starts,
        lang: file.lang,
        is_init_py: file.is_init_py,
        declarations: Vec::new(),
        imports: Vec::new(),
        re_exports: Vec::new(),
        locally_exported_names: HashSet::new(),
    };
    let root = file.tree.root_node();
    let full_scope = (0, file.source.len());
    state.walk(root, None, false, full_scope, false);

    if !state.locally_exported_names.is_empty() {
        for d in &mut state.declarations {
            if !d.is_local && state.locally_exported_names.contains(&d.name) {
                d.exported = true;
            }
        }
    }

    FileAnalysis {
        declarations: state.declarations,
        imports: state.imports,
        re_exports: state.re_exports,
    }
}

/// Convenience helper for callers that only have raw source text.
pub fn extract_file_analysis(source: &str, lang: Lang, is_init_py: bool) -> Option<FileAnalysis> {
    let parsed = ParsedFile::parse(source, lang, is_init_py)?;
    Some(analyze_parsed(&parsed))
}

pub(super) struct ExtractState<'a> {
    pub(super) source: &'a str,
    pub(super) starts: &'a [usize],
    pub(super) lang: Lang,
    pub(super) is_init_py: bool,
    pub(super) declarations: Vec<DeclInfo>,
    pub(super) imports: Vec<ImportBinding>,
    pub(super) re_exports: Vec<ReExport>,
    pub(super) locally_exported_names: HashSet<String>,
}

impl<'a> ExtractState<'a> {
    pub(super) fn push_decl(
        &mut self,
        name_node: Node<'_>,
        kind: NavSymbolKind,
        container: Option<&str>,
        exported: bool,
        is_local: bool,
        scope: (usize, usize),
    ) {
        let name = node_text(name_node, self.source).trim();
        if name.is_empty() {
            return;
        }
        let (line, col) = byte_to_line_col_utf16(self.source, self.starts, name_node.start_byte());
        let (_, end_col) = byte_to_line_col_utf16(self.source, self.starts, name_node.end_byte());
        self.declarations.push(DeclInfo {
            name: name.to_owned(),
            kind,
            line,
            col,
            end_col,
            text: clipped_line_text(self.source, self.starts, line),
            container: container.map(str::to_owned),
            exported,
            is_local,
            name_start: name_node.start_byte(),
            name_end: name_node.end_byte(),
            scope_start: scope.0,
            scope_end: scope.1,
        });
    }

    pub(super) fn walk(
        &mut self,
        node: Node<'_>,
        container: Option<&str>,
        in_function: bool,
        scope: (usize, usize),
        exported_parent: bool,
    ) {
        match self.lang {
            Lang::TypeScript | Lang::Tsx | Lang::JavaScript => {
                js_ts::walk(self, node, container, in_function, scope, exported_parent);
            }
            Lang::Rust => rust::walk(self, node, container, in_function, scope),
            Lang::Go => go::walk(self, node, container, in_function, scope),
            Lang::Python => python::walk(self, node, container, in_function, scope),
            Lang::C | Lang::Cpp => c_java::walk_c_cpp(self, node, container, in_function, scope),
            Lang::Java => c_java::walk_java(self, node, container, in_function, scope),
        }
    }

    pub(super) fn walk_children(
        &mut self,
        node: Node<'_>,
        container: Option<&str>,
        in_function: bool,
        scope: (usize, usize),
        exported_parent: bool,
    ) {
        let mut cursor = node.walk();
        for ch in node.children(&mut cursor) {
            self.walk(ch, container, in_function, scope, exported_parent);
        }
    }
}

pub(super) fn first_child_of_kind<'a>(node: Node<'a>, kind: &str) -> Option<Node<'a>> {
    let mut c = node.walk();
    node.children(&mut c).find(|ch| ch.kind() == kind)
}

pub(super) fn extract_go_receiver_type(recv: Node<'_>, source: &str) -> Option<String> {
    go::extract_receiver_type(recv, source)
}

//! Shared internal AST IR types produced by per-language extractors and consumed
//! by cursor analysis, definition resolution, reference search, and file outline.

use super::{NavSymbolKind, ReferenceKind};

#[derive(Debug, Clone)]
pub struct DeclInfo {
    pub name: String,
    pub kind: NavSymbolKind,
    /// 1-based line number.
    pub line: u64,
    /// 0-based UTF-16 start column.
    pub col: u32,
    /// 0-based UTF-16 end column.
    pub end_col: u32,
    pub text: String,
    /// Enclosing type / impl / class / interface / object name (e.g. `"Alder"`, `"Server"`).
    pub container: Option<String>,
    pub exported: bool,
    pub is_local: bool,
    pub name_start: usize,
    pub name_end: usize,
    /// Enclosing scope byte range `[scope_start, scope_end]` where this declaration is visible.
    pub scope_start: usize,
    pub scope_end: usize,
}

#[derive(Debug, Clone)]
pub struct ImportBinding {
    /// Local identifier visible in this file (e.g. `c` in `import { b as c }`, or `api` in `import * as api`).
    pub local_name: String,
    /// Name in the target module (`None` for pure namespace imports, `Some("default")` for default imports).
    pub imported_name: Option<String>,
    /// Module/file specifier (e.g. `"./use-service"`, `"@/api"`, `"crate::paths"`, `"github.com/org/pkg"`).
    pub specifier: String,
    /// True when the binding can act as a namespace/module qualifier (`import * as ns`, Go package, Rust module).
    pub is_namespace: bool,
    pub is_default: bool,
    pub name_start: usize,
    pub name_end: usize,
}

#[derive(Debug, Clone)]
pub struct ReExport {
    /// Exported symbol name (`None` for wildcard `export * from` / `pub use mod::*`).
    pub exported_name: Option<String>,
    /// Original symbol name in the target module (defaults to `exported_name` if `None`).
    pub original_name: Option<String>,
    /// Target specifier, or local identifier name when `is_local_spread` is true.
    pub specifier: String,
    /// True for object spread re-exports such as `export const api = { ...searchApi }`.
    pub is_local_spread: bool,
}

#[derive(Debug, Clone)]
pub struct FileAnalysis {
    pub declarations: Vec<DeclInfo>,
    pub imports: Vec<ImportBinding>,
    pub re_exports: Vec<ReExport>,
}

impl FileAnalysis {
    pub fn find_import_by_local(&self, local_name: &str) -> Option<&ImportBinding> {
        self.imports.iter().find(|i| i.local_name == local_name)
    }

    pub fn find_local_decl(
        &self,
        name: &str,
        cursor_byte: usize,
        exclude_line: u64,
    ) -> Option<&DeclInfo> {
        self.declarations
            .iter()
            .filter(|d| {
                d.is_local
                    && d.name == name
                    && d.line != exclude_line
                    && d.scope_start <= cursor_byte
                    && cursor_byte <= d.scope_end
                    && d.name_start <= cursor_byte
            })
            .min_by_key(|d| d.scope_end - d.scope_start)
    }

    pub fn find_top_level_decl(&self, name: &str, exclude_line: u64) -> Option<&DeclInfo> {
        self.declarations.iter().find(|d| {
            !d.is_local && d.container.is_none() && d.name == name && d.line != exclude_line
        })
    }

    pub fn find_member(
        &self,
        container: &str,
        member: &str,
        exclude_line: Option<u64>,
    ) -> Option<&DeclInfo> {
        self.declarations.iter().find(|d| {
            d.name == member
                && d.container.as_deref() == Some(container)
                && exclude_line.is_none_or(|l| d.line != l)
        })
    }

    pub fn find_exported_or_top_decl(&self, name: &str, is_default: bool) -> Option<&DeclInfo> {
        if is_default && name == "default" {
            return self
                .declarations
                .iter()
                .find(|d| d.exported && !d.is_local && d.container.is_none());
        }
        self.declarations
            .iter()
            .find(|d| d.name == name && d.exported && !d.is_local && d.container.is_none())
            .or_else(|| {
                self.declarations
                    .iter()
                    .find(|d| d.name == name && !d.is_local && d.container.is_none())
            })
            .or_else(|| {
                self.declarations
                    .iter()
                    .find(|d| d.name == name && d.exported && !d.is_local)
            })
    }
}

#[derive(Debug, Clone)]
pub struct CursorSymbol {
    pub name: String,
    /// Immediate receiver / qualifier before `.` or `::` (e.g. `api` in `api.search`, `paths` in `paths::resolve`).
    pub qualifier: Option<String>,
    /// Full qualifier path segments before the token (e.g. `["crate", "paths"]` in `crate::paths::resolve`).
    pub qualifier_chain: Vec<String>,
    /// Best-effort inferred type name of the receiver (e.g. `"Alder"` for `core.search()`).
    pub receiver_type: Option<String>,
    /// Set when the cursor itself is on a declaration identifier in this file.
    pub on_declaration: Option<DeclInfo>,
    /// Set when the cursor itself is on an import binding identifier in this file.
    pub on_import: Option<ImportBinding>,
    /// Byte offset of the clicked identifier in the file.
    pub cursor_byte: usize,
}

#[derive(Debug, Clone)]
pub enum CursorTarget {
    ImportPath { specifier: String },
    Symbol(Box<CursorSymbol>),
    None,
}

#[derive(Debug, Clone)]
pub struct AstOccurrence {
    pub line: u64,
    pub col: u32,
    pub end_col: u32,
    pub text: String,
    pub kind: ReferenceKind,
}

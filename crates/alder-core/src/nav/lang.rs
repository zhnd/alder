//! Language detection, thread-local Tree-sitter parser factory, and reusable `ParsedFile`.

use std::cell::RefCell;
use std::path::Path;

use tree_sitter::{Language, Parser, Tree};

use super::text::line_starts;

/// Maximum file size (in bytes) parsed with Tree-sitter on demand.
/// Keeps latency bounded even if a repository contains huge generated files.
pub const MAX_PARSE_BYTES: usize = 512 * 1024;

/// Read a regular file into memory only when its size is within [`MAX_PARSE_BYTES`].
pub(super) fn read_bounded_source(abs: &Path) -> Option<String> {
    let meta = std::fs::metadata(abs).ok()?;
    if !meta.is_file() || meta.len() > MAX_PARSE_BYTES as u64 {
        return None;
    }
    std::fs::read_to_string(abs).ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Lang {
    TypeScript,
    Tsx,
    JavaScript,
    Rust,
    Python,
    Go,
    C,
    Cpp,
    Java,
}

impl Lang {
    pub fn from_path(path: &str) -> Option<Self> {
        let ext = path.rsplit('.').next()?.to_ascii_lowercase();
        match ext.as_str() {
            "ts" | "mts" | "cts" => Some(Self::TypeScript),
            "tsx" => Some(Self::Tsx),
            "js" | "mjs" | "cjs" | "jsx" => Some(Self::JavaScript),
            "rs" => Some(Self::Rust),
            "py" | "pyi" => Some(Self::Python),
            "go" => Some(Self::Go),
            "c" => Some(Self::C),
            "h" | "cc" | "cpp" | "cxx" | "hpp" | "hxx" | "hh" => Some(Self::Cpp),
            "java" => Some(Self::Java),
            _ => None,
        }
    }

    pub fn ts_language(self) -> Language {
        match self {
            Self::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Self::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
            Self::JavaScript => tree_sitter_javascript::LANGUAGE.into(),
            Self::Rust => tree_sitter_rust::LANGUAGE.into(),
            Self::Python => tree_sitter_python::LANGUAGE.into(),
            Self::Go => tree_sitter_go::LANGUAGE.into(),
            Self::C => tree_sitter_c::LANGUAGE.into(),
            Self::Cpp => tree_sitter_cpp::LANGUAGE.into(),
            Self::Java => tree_sitter_java::LANGUAGE.into(),
        }
    }

    /// File extensions in the same language ecosystem (scopes fallback ripgrep searches).
    pub fn compatible_extensions(self) -> &'static [&'static str] {
        match self {
            Self::TypeScript | Self::Tsx | Self::JavaScript => {
                &["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]
            }
            Self::Rust => &["rs"],
            Self::Python => &["py", "pyi"],
            Self::Go => &["go"],
            Self::C | Self::Cpp => &["c", "h", "cc", "cpp", "cxx", "hpp", "hxx", "hh"],
            Self::Java => &["java"],
        }
    }

    pub fn is_js_like(self) -> bool {
        matches!(self, Self::TypeScript | Self::Tsx | Self::JavaScript)
    }

    pub fn is_c_like(self) -> bool {
        matches!(self, Self::C | Self::Cpp)
    }

    pub fn matches_path(self, path: &str) -> bool {
        let Some(ext) = path.rsplit('.').next() else {
            return false;
        };
        self.compatible_extensions()
            .iter()
            .any(|e| ext.eq_ignore_ascii_case(e))
    }
}

/// A single-pass parsed Tree-sitter syntax tree paired with its source text and line-start table
/// so cursor analysis, declaration extraction, and occurrence scanning never re-parse the same file.
pub struct ParsedFile<'a> {
    pub source: &'a str,
    pub lang: Lang,
    pub is_init_py: bool,
    pub tree: Tree,
    pub starts: Vec<usize>,
}

impl<'a> ParsedFile<'a> {
    pub fn parse(source: &'a str, lang: Lang, is_init_py: bool) -> Option<Self> {
        let tree = parse_tree(source, lang)?;
        let starts = line_starts(source);
        Some(Self {
            source,
            lang,
            is_init_py,
            tree,
            starts,
        })
    }
}

thread_local! {
    static PARSER: RefCell<Parser> = RefCell::new(Parser::new());
}

/// Parse `source` using a reusable thread-local Tree-sitter parser.
pub fn parse_tree(source: &str, lang: Lang) -> Option<Tree> {
    if source.len() > MAX_PARSE_BYTES {
        return None;
    }
    PARSER.with(|cell| {
        let mut parser = cell.borrow_mut();
        parser.set_language(&lang.ts_language()).ok()?;
        parser.parse(source, None)
    })
}

pub fn is_init_py(path: &str) -> bool {
    path == "__init__.py" || path.ends_with("/__init__.py")
}

/// Returns true for paths that look like test/spec/mock files.
pub fn is_test_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.contains("/__tests__/")
        || lower.contains("/__mocks__/")
        || lower.starts_with("tests/")
        || lower.contains("/tests/")
        || lower.ends_with("_test.go")
        || lower.ends_with("_test.rs")
        || lower.ends_with("_test.py")
        || lower.contains(".test.")
        || lower.contains(".spec.")
        || lower.starts_with("test_")
        || lower.contains("/test_")
}

/// Returns true for declaration stub / generated files that should rank below implementations.
pub fn is_stub_or_generated(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".d.ts")
        || lower.ends_with(".d.mts")
        || lower.ends_with(".d.cts")
        || lower.ends_with(".pyi")
        || lower.contains("/generated/")
        || lower.starts_with("generated/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_extensions_and_compatible_ecosystems() {
        assert_eq!(Lang::from_path("src/app.tsx"), Some(Lang::Tsx));
        assert_eq!(Lang::from_path("src/util.mts"), Some(Lang::TypeScript));
        assert_eq!(Lang::from_path("include/hdr.h"), Some(Lang::Cpp));
        assert_eq!(Lang::from_path("README.md"), None);
        assert!(Lang::TypeScript.matches_path("web/foo.jsx"));
        assert!(!Lang::TypeScript.matches_path("crates/foo.rs"));
        assert!(Lang::C.matches_path("src/header.hpp"));
    }

    #[test]
    fn detects_test_and_generated_paths() {
        assert!(is_test_path("web/src/app.test.tsx"));
        assert!(is_test_path("pkg/srv/server_test.go"));
        assert!(is_test_path("tests/integration.rs"));
        assert!(!is_test_path("web/src/modules/files/definition.ts"));
        assert!(is_stub_or_generated("web/src/generated/Hit.ts"));
        assert!(is_stub_or_generated("types/global.d.ts"));
    }
}

//! Language metadata, `tree-sitter-tags` configuration cache, and text utilities.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ops::Range;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use tree_sitter::{Language, Node, Tree};
use tree_sitter_tags::{TagsConfiguration, TagsContext};

use super::NavSymbolKind;

/// Maximum file size (in bytes) parsed with Tree-sitter on demand.
pub const MAX_PARSE_BYTES: usize = 512 * 1024;
const MAX_LINE_CHARS: usize = 240;

const TS_TAGS_EXTRA: &str = r#"
(type_alias_declaration name: (type_identifier) @name) @definition.type
(enum_declaration name: (identifier) @name) @definition.enum
(export_statement declaration: (lexical_declaration (variable_declarator name: (identifier) @name))) @definition.constant
"#;

const JS_TAGS_EXTRA: &str = r#"
(export_statement declaration: (lexical_declaration (variable_declarator name: (identifier) @name))) @definition.constant
"#;

const RUST_TAGS_EXTRA: &str = r#"
(const_item name: (identifier) @name) @definition.constant
(static_item name: (identifier) @name) @definition.constant
"#;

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

    pub fn matches_path(self, path: &str) -> bool {
        let Some(ext) = path.rsplit('.').next() else {
            return false;
        };
        self.compatible_extensions()
            .iter()
            .any(|e| ext.eq_ignore_ascii_case(e))
    }

    pub fn tags_config(self) -> &'static TagsConfiguration {
        static TS: OnceLock<TagsConfiguration> = OnceLock::new();
        static TSX: OnceLock<TagsConfiguration> = OnceLock::new();
        static JS: OnceLock<TagsConfiguration> = OnceLock::new();
        static RUST: OnceLock<TagsConfiguration> = OnceLock::new();
        static PYTHON: OnceLock<TagsConfiguration> = OnceLock::new();
        static GO: OnceLock<TagsConfiguration> = OnceLock::new();
        static C: OnceLock<TagsConfiguration> = OnceLock::new();
        static CPP: OnceLock<TagsConfiguration> = OnceLock::new();
        static JAVA: OnceLock<TagsConfiguration> = OnceLock::new();

        let build = |lang: Language, query: &str, locals: &str| {
            TagsConfiguration::new(lang, query, locals)
                .expect("bundled tree-sitter tags query valid")
        };
        match self {
            Self::TypeScript => TS.get_or_init(|| {
                let q = format!(
                    "{}\n{}\n{}",
                    tree_sitter_javascript::TAGS_QUERY,
                    tree_sitter_typescript::TAGS_QUERY,
                    TS_TAGS_EXTRA
                );
                build(self.ts_language(), &q, tree_sitter_typescript::LOCALS_QUERY)
            }),
            Self::Tsx => TSX.get_or_init(|| {
                let q = format!(
                    "{}\n{}\n{}",
                    tree_sitter_javascript::TAGS_QUERY,
                    tree_sitter_typescript::TAGS_QUERY,
                    TS_TAGS_EXTRA
                );
                build(self.ts_language(), &q, tree_sitter_typescript::LOCALS_QUERY)
            }),
            Self::JavaScript => JS.get_or_init(|| {
                let q = format!("{}\n{}", tree_sitter_javascript::TAGS_QUERY, JS_TAGS_EXTRA);
                build(self.ts_language(), &q, tree_sitter_javascript::LOCALS_QUERY)
            }),
            Self::Rust => RUST.get_or_init(|| {
                let q = format!("{}\n{}", tree_sitter_rust::TAGS_QUERY, RUST_TAGS_EXTRA);
                build(self.ts_language(), &q, "")
            }),
            Self::Python => {
                PYTHON.get_or_init(|| build(self.ts_language(), tree_sitter_python::TAGS_QUERY, ""))
            }
            Self::Go => {
                GO.get_or_init(|| build(self.ts_language(), tree_sitter_go::TAGS_QUERY, ""))
            }
            Self::C => C.get_or_init(|| build(self.ts_language(), tree_sitter_c::TAGS_QUERY, "")),
            Self::Cpp => {
                CPP.get_or_init(|| build(self.ts_language(), tree_sitter_cpp::TAGS_QUERY, ""))
            }
            Self::Java => {
                JAVA.get_or_init(|| build(self.ts_language(), tree_sitter_java::TAGS_QUERY, ""))
            }
        }
    }
}

#[derive(Debug, Clone)]
pub(super) struct TagInfo {
    pub name: String,
    pub kind: NavSymbolKind,
    pub is_definition: bool,
    pub line: u64,
    pub col: u32,
    pub end_col: u32,
    pub name_range: Range<usize>,
    pub text: String,
}

thread_local! {
    static TAGS_CTX: RefCell<TagsContext> = RefCell::new(TagsContext::new());
}

/// Parse `source` using the reusable thread-local parser inside `TagsContext`.
pub(super) fn parse_tree(source: &str, lang: Lang) -> Option<Tree> {
    if source.len() > MAX_PARSE_BYTES {
        return None;
    }
    TAGS_CTX.with(|cell| {
        let mut ctx = cell.borrow_mut();
        ctx.parser.set_language(&lang.ts_language()).ok()?;
        ctx.parser.parse(source, None)
    })
}

/// Extract deduplicated definition/reference tags using `tree-sitter-tags`.
pub(super) fn extract_tags(source: &str, lang: Lang, cancel: Option<&AtomicBool>) -> Vec<TagInfo> {
    if source.len() > MAX_PARSE_BYTES || is_likely_minified(source) {
        return Vec::new();
    }
    if cancel.is_some_and(|c| c.load(Ordering::Relaxed)) {
        return Vec::new();
    }
    let config = lang.tags_config();
    let flag = AtomicUsize::new(0);
    TAGS_CTX.with(|cell| {
        let mut ctx = cell.borrow_mut();
        let Ok((iter, _)) = ctx.generate_tags(config, source.as_bytes(), Some(&flag)) else {
            return Vec::new();
        };
        let mut out: Vec<TagInfo> = Vec::new();
        let mut seen: HashMap<(usize, usize, bool), usize> = HashMap::new();
        for item in iter {
            if cancel.is_some_and(|c| c.load(Ordering::Relaxed)) {
                flag.store(1, Ordering::Relaxed);
                break;
            }
            let Ok(tag) = item else {
                continue;
            };
            let Some(name) = source.get(tag.name_range.clone()) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            let syntax = config.syntax_type_name(tag.syntax_type_id);
            let kind = map_tag_kind(lang, syntax, source.get(tag.range.clone()).unwrap_or(""));
            let key = (tag.name_range.start, tag.name_range.end, tag.is_definition);
            if let Some(&prev_idx) = seen.get(&key) {
                // Prefer more specific kinds (function/class/etc.) over generic `Const`.
                if out[prev_idx].kind == NavSymbolKind::Const && kind != NavSymbolKind::Const {
                    out[prev_idx].kind = kind;
                }
                continue;
            }
            let line_text = source.get(tag.line_range.clone()).unwrap_or("");
            seen.insert(key, out.len());
            out.push(TagInfo {
                name: name.to_owned(),
                kind,
                is_definition: tag.is_definition,
                line: tag.span.start.row as u64 + 1,
                col: tag.utf16_column_range.start as u32,
                end_col: tag.utf16_column_range.end as u32,
                name_range: tag.name_range,
                text: clip_line(line_text),
            });
        }
        out
    })
}

fn map_tag_kind(lang: Lang, syntax: &str, snippet: &str) -> NavSymbolKind {
    if lang == Lang::Rust {
        match syntax {
            "class" => {
                let trimmed = strip_rust_prefix(snippet);
                if trimmed.starts_with("enum ") {
                    return NavSymbolKind::Enum;
                }
                if trimmed.starts_with("type ") {
                    return NavSymbolKind::Type;
                }
                return NavSymbolKind::Struct;
            }
            "interface" => return NavSymbolKind::Trait,
            _ => {}
        }
    }
    match syntax {
        "function" | "macro" => NavSymbolKind::Function,
        "method" => NavSymbolKind::Method,
        "class" => NavSymbolKind::Class,
        "interface" => NavSymbolKind::Interface,
        "type" => NavSymbolKind::Type,
        "enum" => NavSymbolKind::Enum,
        "struct" => NavSymbolKind::Struct,
        "trait" => NavSymbolKind::Trait,
        "module" => NavSymbolKind::Module,
        "constant" => NavSymbolKind::Const,
        _ => NavSymbolKind::Variable,
    }
}

fn strip_rust_prefix(snippet: &str) -> &str {
    let mut s = snippet.trim_start();
    if let Some(rest) = s.strip_prefix("pub") {
        let rest = rest.trim_start();
        s = if let Some(after_paren) = rest.strip_prefix('(') {
            after_paren
                .split_once(')')
                .map_or(rest, |(_, tail)| tail.trim_start())
        } else {
            rest
        };
    }
    s
}

pub(super) fn read_bounded_source(abs: &Path) -> Option<String> {
    let meta = std::fs::metadata(abs).ok()?;
    if !meta.is_file() || meta.len() > MAX_PARSE_BYTES as u64 {
        return None;
    }
    std::fs::read_to_string(abs).ok()
}

pub(super) fn is_likely_minified(source: &str) -> bool {
    let mut non_empty = 0usize;
    let mut long_lines = 0usize;
    for line in source.lines().take(20) {
        if !line.trim().is_empty() {
            non_empty += 1;
            if line.len() > 2_000 {
                long_lines += 1;
            }
        }
    }
    non_empty > 0 && long_lines * 2 >= non_empty
}

pub(super) fn is_test_path(path: &str) -> bool {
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

pub(super) fn is_stub_or_generated(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".d.ts")
        || lower.ends_with(".d.mts")
        || lower.ends_with(".d.cts")
        || lower.ends_with(".pyi")
        || lower.contains("/generated/")
        || lower.starts_with("generated/")
}

pub(super) fn line_starts(source: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (i, b) in source.bytes().enumerate() {
        if b == b'\n' {
            starts.push(i + 1);
        }
    }
    starts
}

pub(super) fn line_col_utf16_to_byte(
    source: &str,
    starts: &[usize],
    line_1based: u64,
    col_utf16: u32,
) -> Option<usize> {
    let idx = line_1based.checked_sub(1)? as usize;
    let line_start = *starts.get(idx)?;
    let line_end = starts.get(idx + 1).copied().unwrap_or(source.len());
    let line = source[line_start..line_end].trim_end_matches(['\n', '\r']);
    let mut utf16 = 0u32;
    for (off, ch) in line.char_indices() {
        if utf16 >= col_utf16 {
            return Some(line_start + off);
        }
        utf16 += ch.len_utf16() as u32;
    }
    Some(line_start + line.len())
}

pub(super) fn clip_line(raw: &str) -> String {
    let trimmed = raw.trim_end_matches(['\n', '\r']);
    if trimmed.chars().count() <= MAX_LINE_CHARS {
        return trimmed.to_owned();
    }
    let end = trimmed
        .char_indices()
        .nth(MAX_LINE_CHARS)
        .map_or(trimmed.len(), |(i, _)| i);
    format!("{}…", &trimmed[..end])
}

pub(super) fn is_identifier(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_alphabetic() || first == '_' || first == '$')
        && chars.all(|c| c.is_alphanumeric() || c == '_' || c == '$')
}

pub(super) fn is_comment_or_string(mut node: Node<'_>) -> bool {
    loop {
        let k = node.kind();
        if k.contains("comment") || is_string_kind(k) {
            return true;
        }
        match node.parent() {
            Some(p) => node = p,
            None => return false,
        }
    }
}

pub(super) fn is_string_kind(kind: &str) -> bool {
    matches!(
        kind,
        "string"
            | "string_literal"
            | "string_fragment"
            | "string_content"
            | "template_string"
            | "interpreted_string_literal"
            | "raw_string_literal"
            | "char_literal"
            | "system_lib_string"
    )
}

pub(super) fn is_import_node(mut node: Node<'_>) -> bool {
    loop {
        let k = node.kind();
        if k.contains("import")
            || k == "use_declaration"
            || k == "preproc_include"
            || k == "export_statement"
        {
            return true;
        }
        match node.parent() {
            Some(p) => node = p,
            None => return false,
        }
    }
}

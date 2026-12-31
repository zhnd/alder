//! Lightweight, zero-LSP code navigation (`goto_definition`, `find_references`,
//! and `file_symbols`) powered by `tree-sitter-tags`, `oxc_resolver`, and ripgrep.
//!
//! Parses only the clicked file, its direct imports, and bounded search candidates
//! on demand — zero background indexing and zero startup overhead on million-file
//! monorepos.

mod cursor;
mod definition;
mod lang;
mod locals;
mod references;
mod resolve;
mod symbols;

use serde::{Deserialize, Serialize};

pub use definition::goto_definition;
pub use references::find_references;
pub use symbols::{extract_outline_symbols, file_symbols};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum NavSymbolKind {
    Function,
    Method,
    Class,
    Interface,
    Type,
    Enum,
    Struct,
    Trait,
    Module,
    Const,
    Variable,
    Field,
    File,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum DefinitionSource {
    Import,
    Local,
    TypeHint,
    SamePackage,
    Workspace,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct DefinitionHit {
    pub path: String,
    /// 1-based line number.
    pub line: u64,
    /// 0-based UTF-16 start column.
    pub col: u32,
    /// 0-based UTF-16 end column.
    pub end_col: u32,
    pub text: String,
    pub kind: NavSymbolKind,
    /// Enclosing class / struct / impl / trait / interface name, if any.
    pub container: Option<String>,
    pub source: DefinitionSource,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct DefinitionResult {
    pub token: String,
    pub hits: Vec<DefinitionHit>,
    /// True when the clicked token is itself a declaration site (UI can switch to references).
    pub on_declaration: bool,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind {
    Definition,
    Import,
    Reference,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceConfidence {
    /// Defining file or clicked origin file.
    Exact,
    /// File that directly imports the defining module.
    Direct,
    /// Whole-word AST identifier match in the same language without a direct import edge.
    Textual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceScope {
    Local,
    File,
    Package,
    Workspace,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ReferenceHit {
    pub path: String,
    /// 1-based line number.
    pub line: u64,
    /// 0-based UTF-16 start column.
    pub col: u32,
    /// 0-based UTF-16 end column.
    pub end_col: u32,
    pub text: String,
    pub kind: ReferenceKind,
    pub confidence: ReferenceConfidence,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ReferencesResult {
    pub token: String,
    pub scope: ReferenceScope,
    pub defined_in: Option<String>,
    pub hits: Vec<ReferenceHit>,
    pub total: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum OutlineSymbolKind {
    Function,
    Method,
    Class,
    Interface,
    Type,
    Enum,
    Struct,
    Trait,
    Impl,
    Const,
    Heading,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct OutlineSymbol {
    pub name: String,
    pub kind: OutlineSymbolKind,
    /// 1-based line number.
    pub line: u64,
    /// Enclosing class / struct / impl / trait name, if any.
    pub container: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct NavRequest {
    pub path: String,
    /// 1-based line number (0 if unavailable).
    pub line: u64,
    /// 0-based UTF-16 column offset within `line`.
    pub col: u32,
    /// Fallback clicked token text (used for non-Tree-sitter files or when `line == 0`).
    #[serde(default)]
    pub token: Option<String>,
    /// Optional unsaved or historical file content; when omitted, reads `path` from disk.
    #[serde(default)]
    pub content: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pathlist::PathList;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::AtomicBool;

    fn temp_repo(tag: &str, files: &[(&str, &str)]) -> (PathBuf, PathList) {
        let dir = std::env::temp_dir().join(format!(
            "alder-nav-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        let mut paths = Vec::new();
        for (rel, content) in files {
            let full = dir.join(rel);
            if let Some(p) = full.parent() {
                fs::create_dir_all(p).unwrap();
            }
            fs::write(&full, content).unwrap();
            paths.push((*rel).to_owned());
        }
        let root = fs::canonicalize(&dir).unwrap();
        (root, PathList::new(paths, false))
    }

    fn col_of(src: &str, line_1based: u64, needle: &str) -> u32 {
        let line = src.lines().nth(line_1based as usize - 1).unwrap();
        let byte = line.find(needle).unwrap();
        line[..byte].encode_utf16().count() as u32
    }

    #[test]
    fn all_bundled_tags_configs_compile() {
        for lang in [
            lang::Lang::TypeScript,
            lang::Lang::Tsx,
            lang::Lang::JavaScript,
            lang::Lang::Rust,
            lang::Lang::Python,
            lang::Lang::Go,
            lang::Lang::C,
            lang::Lang::Cpp,
            lang::Lang::Java,
        ] {
            let _ = lang.tags_config();
        }
    }

    #[test]
    fn resolves_tsconfig_alias_imports_and_on_declaration() {
        let app_ts = "import { formatDate } from \"@/utils/date\";\n// formatDate in comment\nconst out = formatDate();\n";
        let date_ts = "export function formatDate(): string {\n  return \"2026\";\n}\n";
        let (root, list) = temp_repo(
            "ts-oxc",
            &[
                (
                    "tsconfig.json",
                    "{\n  // comment in jsonc\n  \"compilerOptions\": { \"paths\": { \"@/*\": [\"./src/*\"] } },\n}\n",
                ),
                ("src/utils/date.ts", date_ts),
                ("src/app.ts", app_ts),
            ],
        );
        let cancel = AtomicBool::new(false);

        // Clicking on import specifier resolves file via oxc_resolver
        let imp = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/app.ts".into(),
                line: 1,
                col: col_of(app_ts, 1, "@/utils/date"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(imp.hits.len(), 1);
        assert_eq!(imp.hits[0].path, "src/utils/date.ts");
        assert_eq!(imp.hits[0].kind, NavSymbolKind::File);

        // Clicking on call resolves imported definition
        let call = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/app.ts".into(),
                line: 3,
                col: col_of(app_ts, 3, "formatDate"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(call.hits.len(), 1);
        assert_eq!(call.hits[0].path, "src/utils/date.ts");
        assert_eq!(call.hits[0].line, 1);
        assert_eq!(call.hits[0].source, DefinitionSource::Import);

        // Clicking on comment bails out
        let comment = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/app.ts".into(),
                line: 2,
                col: col_of(app_ts, 2, "formatDate"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert!(comment.token.is_empty());
        assert!(comment.hits.is_empty());

        // Clicking directly on declaration flags `on_declaration`
        let on_decl = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/utils/date.ts".into(),
                line: 1,
                col: col_of(date_ts, 1, "formatDate"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert!(on_decl.on_declaration);

        // Find references excludes comment line and marks importer as Direct
        let refs = find_references(
            &root,
            &list,
            &NavRequest {
                path: "src/utils/date.ts".into(),
                line: 1,
                col: col_of(date_ts, 1, "formatDate"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(refs.defined_in.as_deref(), Some("src/utils/date.ts"));
        assert!(
            !refs
                .hits
                .iter()
                .any(|h| h.path == "src/app.ts" && h.line == 2)
        );
        assert!(refs.hits.iter().any(|h| {
            h.path == "src/app.ts" && h.line == 3 && h.confidence == ReferenceConfidence::Direct
        }));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolves_rust_mod_and_extracts_symbols() {
        let lib_rs = "mod helper;\npub struct Engine;\nimpl Engine {\n    pub fn run(&self) { helper::greet(); }\n}\n";
        let helper_rs = "pub fn greet() {}\n";
        let (root, list) = temp_repo(
            "rust",
            &[("src/lib.rs", lib_rs), ("src/helper.rs", helper_rs)],
        );
        let cancel = AtomicBool::new(false);

        let mod_jump = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/lib.rs".into(),
                line: 1,
                col: col_of(lib_rs, 1, "helper"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(mod_jump.hits[0].path, "src/helper.rs");

        let fn_jump = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "src/lib.rs".into(),
                line: 4,
                col: col_of(lib_rs, 4, "greet"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(fn_jump.hits[0].path, "src/helper.rs");
        assert_eq!(fn_jump.hits[0].line, 1);

        let syms = file_symbols(&root, "src/lib.rs", None).unwrap();
        assert!(
            syms.iter()
                .any(|s| s.name == "Engine" && s.kind == OutlineSymbolKind::Struct)
        );
        assert!(
            syms.iter()
                .any(|s| s.name == "run" && s.kind == OutlineSymbolKind::Method)
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extracts_markdown_and_css_outline_symbols() {
        let md = "# Title\n```md\n# Ignored\n```\n## Section\n";
        let syms = extract_outline_symbols(md, "README.md");
        assert_eq!(syms.len(), 2);
        assert_eq!(syms[0].name, "Title");
        assert_eq!(syms[1].name, "Section");

        let css = ".btn {\n  color: red;\n}\n";
        let css_syms = extract_outline_symbols(css, "app.css");
        assert_eq!(css_syms.len(), 1);
        assert_eq!(css_syms[0].name, ".btn");
    }

    #[test]
    fn resolves_local_variables_params_destructuring_and_local_references() {
        let ts_src = "\
const TOP_LIMIT = 10;
export function demo(input: string, { count: num }: { count: number }) {
  const total = num + TOP_LIMIT;
  return total + input.length;
}
export function other() {
  const total = 99;
  return total;
}
";
        let rs_src = "\
fn calc(seed: i32) -> i32 {
    let val = seed + 1;
    let val = val * 2;
    val
}
";
        let (root, list) = temp_repo("locals", &[("demo.ts", ts_src), ("calc.rs", rs_src)]);
        let cancel = AtomicBool::new(false);

        // 1. Clicking local `total` on line 4 jumps to `const total` on line 3
        let r_local = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "demo.ts".into(),
                line: 4,
                col: col_of(ts_src, 4, "total"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r_local.hits.len(), 1);
        assert_eq!(r_local.hits[0].line, 3);
        assert_eq!(r_local.hits[0].source, DefinitionSource::Local);

        // 2. Clicking destructured param `num` jumps to line 2
        let r_param = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "demo.ts".into(),
                line: 3,
                col: col_of(ts_src, 3, "num"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r_param.hits[0].line, 2);

        // 3. Clicking non-exported top-level `TOP_LIMIT` jumps to line 1
        let r_top = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "demo.ts".into(),
                line: 3,
                col: col_of(ts_src, 3, "TOP_LIMIT"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r_top.hits[0].line, 1);

        // 4. Find References on local `total` stays strictly inside `demo` (excludes `other` on lines 7-8)
        let refs = find_references(
            &root,
            &list,
            &NavRequest {
                path: "demo.ts".into(),
                line: 3,
                col: col_of(ts_src, 3, "total"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(refs.scope, ReferenceScope::Local);
        assert_eq!(refs.hits.len(), 2);
        assert!(refs.hits.iter().all(|h| h.line == 3 || h.line == 4));

        // 5. Rust shadowing: RHS `val` on line 3 jumps to line 2, while `val` on line 4 jumps to line 3
        let rs_rhs = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "calc.rs".into(),
                line: 3,
                col: rs_src.lines().nth(2).unwrap().rfind("val").unwrap() as u32,
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(rs_rhs.hits[0].line, 2);

        let rs_ret = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "calc.rs".into(),
                line: 4,
                col: col_of(rs_src, 4, "val"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(rs_ret.hits[0].line, 3);

        // 6. Python & Go local bindings
        let py_src = "def compute(seed):\n    res = seed + 1\n    return res\n";
        let go_src = "package p\nfunc (s *Srv) Run(req int) int {\n\tv := req + 1\n\treturn v\n}\n";
        fs::write(root.join("p.py"), py_src).unwrap();
        fs::write(root.join("g.go"), go_src).unwrap();
        let py_hit = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "p.py".into(),
                line: 3,
                col: col_of(py_src, 3, "res"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(py_hit.hits[0].line, 2);

        let go_hit = goto_definition(
            &root,
            &list,
            &NavRequest {
                path: "g.go".into(),
                line: 4,
                col: col_of(go_src, 4, "v"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(go_hit.hits[0].line, 3);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn real_repo_smoke_test() {
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let repo_root = fs::canonicalize(manifest.parent().unwrap().parent().unwrap()).unwrap();
        let syms = file_symbols(&repo_root, "crates/alder-core/src/lib.rs", None).unwrap();
        assert!(syms.iter().any(|s| s.name == "goto_definition"));
        assert!(syms.iter().any(|s| s.name == "Alder"));
    }
}

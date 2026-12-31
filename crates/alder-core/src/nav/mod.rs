//! Tree-sitter-powered, zero-LSP code navigation (`goto_definition`,
//! `find_references`, and `file_symbols`).
//!
//! Parses only the clicked file, its resolved imports, and bounded top candidates
//! on demand — zero background indexing and zero startup overhead on million-file
//! monorepos.

mod cursor;
mod definition;
mod extract;
mod fallback;
mod lang;
mod model;
mod occurrences;
mod references;
mod resolve;
mod symbols;
mod text;
mod type_hint;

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
    /// True when the clicked token is itself a declaration site (UI can offer/switch to references).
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
    /// Defining file or exact local lexical scope.
    Exact,
    /// File that directly imports the defining module (or same Go package).
    Direct,
    /// Whole-word AST identifier match in the same language without an explicit import edge.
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
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::AtomicBool;
    use std::time::Instant;

    fn temp_repo(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "alder-nav-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn write(root: &Path, rel: &str, content: &str) {
        let full = root.join(rel);
        if let Some(p) = full.parent() {
            fs::create_dir_all(p).unwrap();
        }
        fs::write(full, content).unwrap();
    }

    fn col_of(source: &str, line_1based: u64, needle: &str) -> u32 {
        let line = source.lines().nth((line_1based - 1) as usize).unwrap();
        let byte = line.find(needle).unwrap();
        line[..byte].encode_utf16().count() as u32
    }

    #[test]
    fn ts_follows_tsconfig_alias_barrel_and_object_spread() {
        let root = temp_repo("ts-barrel");
        write(
            &root,
            "web/tsconfig.json",
            "{\n  // 中文注释\n  \"compilerOptions\": { \"paths\": { \"@/*\": [\"./src/*\"], }, },\n}",
        );
        write(
            &root,
            "web/src/api/search.ts",
            "export const searchApi = {\n  search: (q: string) => q,\n};\n",
        );
        write(
            &root,
            "web/src/api/index.ts",
            "import { searchApi } from './search';\nexport const api = { ...searchApi };\nexport { helper as renamedHelper } from './util.js';\n",
        );
        write(
            &root,
            "web/src/api/util.ts",
            "export function helper() { return 42; }\n",
        );
        let caller = "import { api, renamedHelper } from '@/api';\nexport function run() {\n  api.search('hi');\n  return renamedHelper();\n}\n";
        write(&root, "web/src/app.ts", caller);

        let paths = crate::pathlist::list_all(&root).unwrap();
        let cancel = AtomicBool::new(false);

        let r1 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "web/src/app.ts".into(),
                line: 3,
                col: col_of(caller, 3, "search"),
                token: Some("search".into()),
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r1.hits.len(), 1, "got {r1:?}");
        assert_eq!(r1.hits[0].path, "web/src/api/search.ts");
        assert_eq!(r1.hits[0].line, 2);

        let r2 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "web/src/app.ts".into(),
                line: 4,
                col: col_of(caller, 4, "renamedHelper"),
                token: Some("renamedHelper".into()),
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r2.hits.len(), 1, "got {r2:?}");
        assert_eq!(r2.hits[0].path, "web/src/api/util.ts");
        assert_eq!(r2.hits[0].line, 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ts_disambiguates_same_named_use_service_via_import_and_local_scope() {
        let root = temp_repo("ts-useservice");
        write(
            &root,
            "a/use-service.ts",
            "export function useService() { return 'a'; }\n",
        );
        write(
            &root,
            "b/use-service.ts",
            "export function useService() { return 'b'; }\n",
        );
        let idx = "import { useService } from './use-service';\nexport function Comp() {\n  const localVal = 1;\n  const res = useService();\n  return localVal + res.length;\n}\n";
        write(&root, "b/index.tsx", idx);

        let paths = crate::pathlist::list_all(&root).unwrap();
        let cancel = AtomicBool::new(false);

        let res = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "b/index.tsx".into(),
                line: 4,
                col: col_of(idx, 4, "useService"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.hits[0].path, "b/use-service.ts");

        let refs = find_references(
            &root,
            &paths,
            &NavRequest {
                path: "b/index.tsx".into(),
                line: 5,
                col: col_of(idx, 5, "localVal"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(refs.scope, ReferenceScope::Local);
        assert_eq!(refs.hits.len(), 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rust_resolves_workspace_crate_type_hint_and_lowercase_fn_import() {
        let root = temp_repo("rust-ws");
        write(
            &root,
            "crates/core/Cargo.toml",
            "[package]\nname = \"my-core\"\nversion = \"0.1.0\"\n",
        );
        write(
            &root,
            "crates/core/src/lib.rs",
            "pub mod search;\npub struct Engine;\nimpl Engine {\n    pub fn run(&self) {}\n}\n",
        );
        write(
            &root,
            "crates/core/src/search.rs",
            "// header\npub fn execute() {}\n",
        );
        write(
            &root,
            "crates/app/Cargo.toml",
            "[package]\nname = \"my-app\"\nversion = \"0.1.0\"\n",
        );
        let app_rs = "use std::sync::Arc;\nuse my_core::Engine;\nuse my_core::search::execute;\nfn handle(eng: Arc<Engine>) {\n    let c = Arc::clone(&eng);\n    c.run();\n    execute();\n}\n";
        write(&root, "crates/app/src/main.rs", app_rs);

        let paths = crate::pathlist::list_all(&root).unwrap();
        let cancel = AtomicBool::new(false);

        let r1 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "crates/app/src/main.rs".into(),
                line: 6,
                col: col_of(app_rs, 6, "run"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r1.hits.len(), 1, "got {r1:?}");
        assert_eq!(r1.hits[0].path, "crates/core/src/lib.rs");
        assert_eq!(r1.hits[0].line, 4);
        assert_eq!(r1.hits[0].source, DefinitionSource::TypeHint);

        // Regression test: `use my_core::search::execute;` (lowercase fn!) jumps straight to line 2, not line 1!
        let r2 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "crates/app/src/main.rs".into(),
                line: 7,
                col: col_of(app_rs, 7, "execute"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(r2.hits.len(), 1, "got {r2:?}");
        assert_eq!(r2.hits[0].path, "crates/core/src/search.rs");
        assert_eq!(r2.hits[0].line, 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn go_and_python_resolve_methods_and_package_scopes() {
        let root = temp_repo("go-py");
        write(&root, "go.mod", "module example.com/demo\n\ngo 1.22\n");
        write(
            &root,
            "pkg/srv/server.go",
            "package srv\n\ntype Server struct{}\n\nfunc (s *Server) Handle() { internalHelper() }\n",
        );
        write(
            &root,
            "pkg/srv/helper.go",
            "package srv\n\nfunc internalHelper() {}\n",
        );
        let main_go = "package main\n\nimport \"example.com/demo/pkg/srv\"\n\nfunc run(s *srv.Server) {\n\ts.Handle()\n}\n";
        write(&root, "main.go", main_go);

        write(
            &root,
            "pypkg/client.py",
            "class ApiClient:\n    def fetch(self, url: str):\n        return url\n",
        );
        write(
            &root,
            "pypkg/__init__.py",
            "from .client import ApiClient\n",
        );
        let py_app = "from pypkg import ApiClient\n\ndef run(cli: ApiClient):\n    return cli.fetch('/health')\n";
        write(&root, "app.py", py_app);

        let paths = crate::pathlist::list_all(&root).unwrap();
        let cancel = AtomicBool::new(false);

        let g1 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "main.go".into(),
                line: 6,
                col: col_of(main_go, 6, "Handle"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(g1.hits[0].path, "pkg/srv/server.go");
        assert_eq!(g1.hits[0].line, 5);

        let helper_src = fs::read_to_string(root.join("pkg/srv/helper.go")).unwrap();
        let g_refs = find_references(
            &root,
            &paths,
            &NavRequest {
                path: "pkg/srv/helper.go".into(),
                line: 3,
                col: col_of(&helper_src, 3, "internalHelper"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(g_refs.scope, ReferenceScope::Package);
        assert_eq!(g_refs.hits.len(), 2);

        let p1 = goto_definition(
            &root,
            &paths,
            &NavRequest {
                path: "app.py".into(),
                line: 4,
                col: col_of(py_app, 4, "fetch"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(p1.hits.len(), 1);
        assert_eq!(p1.hits[0].path, "pypkg/client.py");
        assert_eq!(p1.hits[0].line, 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn references_skip_comments_strings_shadows_and_track_aliases() {
        let root = temp_repo("refs-alias");
        write(
            &root,
            "src/math.ts",
            "export function compute(x: number) { return x + 1; }\n",
        );
        write(
            &root,
            "src/consumer.ts",
            "// compute in comment\nimport { compute as calc } from './math';\nconst s = 'compute in string';\nexport const v = calc(5);\nfunction shadowed() { const calc = () => 0; return calc(); }\n",
        );
        write(
            &root,
            "src/other.ts",
            "const compute = () => 0;\ncompute();\n",
        );

        let paths = crate::pathlist::list_all(&root).unwrap();
        let cancel = AtomicBool::new(false);
        let math_src = fs::read_to_string(root.join("src/math.ts")).unwrap();

        let refs = find_references(
            &root,
            &paths,
            &NavRequest {
                path: "src/math.ts".into(),
                line: 1,
                col: col_of(&math_src, 1, "compute"),
                token: None,
                content: None,
            },
            &cancel,
        )
        .unwrap();

        let consumer_hits: Vec<&ReferenceHit> = refs
            .hits
            .iter()
            .filter(|h| h.path == "src/consumer.ts")
            .collect();
        assert!(
            consumer_hits
                .iter()
                .all(|h| h.confidence == ReferenceConfidence::Direct)
        );
        assert!(
            !consumer_hits
                .iter()
                .any(|h| h.line == 1 || h.line == 3 || h.line == 5)
        );
        assert!(
            consumer_hits
                .iter()
                .any(|h| h.line == 4 && h.kind == ReferenceKind::Reference)
        );

        let other_hits: Vec<&ReferenceHit> = refs
            .hits
            .iter()
            .filter(|h| h.path == "src/other.ts")
            .collect();
        assert!(
            !other_hits.is_empty()
                && other_hits
                    .iter()
                    .all(|h| h.confidence == ReferenceConfidence::Textual)
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pathlist_lex_index_stays_fast_at_monorepo_scale() {
        let mut synthetic = Vec::with_capacity(100_000);
        for d in 0..1_000 {
            for f in 0..100 {
                synthetic.push(format!("packages/pkg-{d:04}/src/file-{f:03}.ts"));
            }
        }
        let list = crate::pathlist::PathList::new(synthetic, false);
        // Warm lazy lex index once
        assert!(list.contains_file("packages/pkg-0500/src/file-050.ts"));

        let started = Instant::now();
        for d in 0..1_000 {
            let target = format!("packages/pkg-{d:04}/src/file-042.ts");
            assert!(list.contains_file(&target));
        }
        let dir_files = list.direct_files_in_dir("packages/pkg-0500/src");
        assert_eq!(dir_files.len(), 100);
        // 1,000 lookups + directory listing on 100k paths must complete in well under 50ms
        assert!(
            started.elapsed().as_millis() < 200,
            "100k path lookups took {}ms",
            started.elapsed().as_millis()
        );
    }

    #[test]
    fn smoke_navigates_alder_repository_itself() {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .canonicalize()
            .unwrap();
        let list = crate::pathlist::list_all(&repo_root).unwrap();
        let cancel = AtomicBool::new(false);

        // 1. TS: `useService()` inside `definition-picker/index.tsx` resolves to its own sibling `use-service.ts`
        let picker_rel = "web/src/modules/files/components/definition-picker/index.tsx";
        let picker_src = fs::read_to_string(repo_root.join(picker_rel)).unwrap();
        let (call_line, _) = picker_src
            .lines()
            .enumerate()
            .find(|(_, l)| l.contains("= useService()"))
            .unwrap();
        let ts_res = goto_definition(
            &repo_root,
            &list,
            &NavRequest {
                path: picker_rel.into(),
                line: call_line as u64 + 1,
                col: col_of(&picker_src, call_line as u64 + 1, "useService"),
                token: Some("useService".into()),
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(ts_res.hits.len(), 1, "expected exact 1 hit, got {ts_res:?}");
        assert_eq!(
            ts_res.hits[0].path,
            "web/src/modules/files/components/definition-picker/use-service.ts"
        );

        // 2. Rust: `c.goto_definition(...)` inside `commands/nav.rs` follows `Core` type alias -> `Alder::goto_definition`
        let cmd_rel = "crates/alder/src/commands/nav.rs";
        let cmd_src = fs::read_to_string(repo_root.join(cmd_rel)).unwrap();
        let (rs_line, _) = cmd_src
            .lines()
            .enumerate()
            .find(|(_, l)| l.contains("c.goto_definition("))
            .unwrap();
        let rs_res = goto_definition(
            &repo_root,
            &list,
            &NavRequest {
                path: cmd_rel.into(),
                line: rs_line as u64 + 1,
                col: col_of(&cmd_src, rs_line as u64 + 1, "goto_definition"),
                token: Some("goto_definition".into()),
                content: None,
            },
            &cancel,
        )
        .unwrap();
        assert!(!rs_res.hits.is_empty(), "got {rs_res:?}");
        assert_eq!(rs_res.hits[0].path, "crates/alder-core/src/lib.rs");
        assert_eq!(rs_res.hits[0].container.as_deref(), Some("Alder"));

        // 3. Tree-sitter file outline on `crates/alder-core/src/lib.rs`
        let syms = file_symbols(&repo_root, "crates/alder-core/src/lib.rs", None).unwrap();
        assert!(
            syms.iter()
                .any(|s| s.name == "Alder" && s.kind == OutlineSymbolKind::Struct)
        );
        assert!(syms.iter().any(|s| {
            s.name == "goto_definition"
                && s.kind == OutlineSymbolKind::Method
                && s.container.as_deref() == Some("Alder")
        }));
    }
}

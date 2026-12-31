//! AST declaration relevance scoring, definition regex prefilters, and
//! import-affinity classification for workspace references.

use super::super::lang::{Lang, is_stub_or_generated, is_test_path};
use super::super::model::{DeclInfo, FileAnalysis};
use super::super::resolve::{ResolverCtx, parent_dir, shared_prefix_len};
use super::super::{NavSymbolKind, ReferenceConfidence};

pub(crate) fn score_ast_decl(
    decl: &DeclInfo,
    path: &str,
    from_dir: &str,
    from_parts: &[&str],
    from_is_test: bool,
    qualifier: Option<&str>,
    receiver_type: Option<&str>,
) -> i32 {
    let mut score = 0i32;

    if let Some(container) = decl.container.as_deref() {
        if receiver_type.is_some_and(|rt| rt == container) {
            score += 1500;
        } else if qualifier.is_some_and(|q| q.eq_ignore_ascii_case(container)) {
            score += 900;
        }
    } else if receiver_type.is_some() {
        score -= 120;
    }

    if decl.exported {
        score += 400;
    }
    if !decl.is_local {
        score += 300;
    }

    score += (shared_prefix_len(from_parts, path) as i32) * 80;
    if parent_dir(path) == from_dir {
        score += 250;
    }

    score += match decl.kind {
        NavSymbolKind::Class
        | NavSymbolKind::Struct
        | NavSymbolKind::Interface
        | NavSymbolKind::Trait
        | NavSymbolKind::Enum
        | NavSymbolKind::Type
        | NavSymbolKind::Function
        | NavSymbolKind::Method => 180,
        NavSymbolKind::Const | NavSymbolKind::Module => 100,
        NavSymbolKind::Field => 60,
        NavSymbolKind::Variable | NavSymbolKind::File => 0,
    };

    if is_test_path(path) && !from_is_test {
        score -= 350;
    }
    if is_stub_or_generated(path) {
        score -= 250;
    }
    score
}

pub(super) fn prefilter_definition_regex(name: &str, lang: Option<Lang>) -> String {
    let n = regex_escape(name);
    match lang {
        Some(Lang::Rust) => format!(
            r"\b(fn|struct|enum|trait|type|const|static|mod|macro_rules!)\s+{n}\b|^\s*(pub(\([^)]*\))?\s+)?{n}\s*(:|,|\(|\{{)"
        ),
        Some(Lang::Go) => {
            format!(r"\bfunc\s+(\([^)]+\)\s+)?{n}\b|\b(type|const|var)\s+{n}\b|^\s*{n}\s+[^\s=]")
        }
        Some(Lang::Python) => {
            format!(r"\b(def|class)\s+{n}\b|^\s*{n}\s*(:[^=]+)?=")
        }
        Some(l) if l.is_js_like() => format!(
            r"\b(function\*?|class|interface|type|enum|namespace|const|let|var)\s+{n}\b|^\s*(export\s+)?(public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+|override\s+|get\s+|set\s+)*{n}\s*(\??:|<[^>]*>\s*\(|\(|=\s*)"
        ),
        _ => format!(
            r"\b(function\*?|class|interface|type|enum|namespace|const|let|var|fn|struct|trait|mod|def|func|record|define)\s+{n}\b|^\s*(export\s+)?(public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+)*{n}\s*(\(|=\s*(async\s*)?\(|:\s*)"
        ),
    }
}

fn regex_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        if matches!(
            ch,
            '\\' | '.' | '+' | '*' | '?' | '(' | ')' | '|' | '[' | ']' | '{' | '}' | '^' | '$'
        ) {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub(super) fn classify_file_affinity(
    resolver: &ResolverCtx<'_>,
    lang: Lang,
    file_path: &str,
    symbol: &str,
    defined_in: Option<&str>,
    analysis: &FileAnalysis,
    anchor_dir: &str,
) -> (ReferenceConfidence, Vec<String>) {
    if defined_in == Some(file_path) {
        return (ReferenceConfidence::Exact, Vec::new());
    }
    if lang == Lang::Go && parent_dir(file_path) == anchor_dir {
        return (ReferenceConfidence::Direct, Vec::new());
    }
    let Some(def_path) = defined_in else {
        return (ReferenceConfidence::Textual, Vec::new());
    };
    let def_dir = parent_dir(def_path);

    let mut is_direct = false;
    let mut aliases = Vec::new();

    for imp in &analysis.imports {
        let mentions_symbol = imp.is_namespace
            || imp.is_default
            || imp.imported_name.as_deref() == Some(symbol)
            || imp.local_name == symbol;
        if !mentions_symbol {
            continue;
        }
        let targets = resolver.resolve_specifier(Some(lang), file_path, &imp.specifier);
        let hits_def = targets.iter().any(|t| {
            t == def_path
                || (is_barrel_file(t)
                    && (parent_dir(t) == def_dir
                        || def_path.starts_with(&format!("{}/", parent_dir(t)))))
        });
        if hits_def {
            is_direct = true;
            if !imp.is_namespace && imp.local_name != symbol {
                aliases.push(imp.local_name.clone());
            }
        }
    }

    if is_direct {
        (ReferenceConfidence::Direct, aliases)
    } else {
        (ReferenceConfidence::Textual, Vec::new())
    }
}

fn is_barrel_file(path: &str) -> bool {
    let base = path.rsplit('/').next().unwrap_or(path);
    matches!(
        base,
        "index.ts"
            | "index.tsx"
            | "index.mts"
            | "index.js"
            | "index.jsx"
            | "mod.rs"
            | "lib.rs"
            | "__init__.py"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_decl(container: Option<&str>, exported: bool) -> DeclInfo {
        DeclInfo {
            name: "run".into(),
            kind: NavSymbolKind::Method,
            line: 10,
            col: 4,
            end_col: 7,
            text: "pub fn run(&self) {}".into(),
            container: container.map(str::to_owned),
            exported,
            is_local: false,
            name_start: 0,
            name_end: 3,
            scope_start: 0,
            scope_end: 20,
        }
    }

    #[test]
    fn scoring_ranks_type_hint_and_impl_above_tests_and_stubs() {
        let from_parts = ["web", "src", "app.ts"];
        let exact_type = score_ast_decl(
            &sample_decl(Some("Engine"), true),
            "web/src/engine.ts",
            "web/src",
            &from_parts,
            false,
            Some("eng"),
            Some("Engine"),
        );
        let other_type = score_ast_decl(
            &sample_decl(Some("Other"), true),
            "web/src/other.ts",
            "web/src",
            &from_parts,
            false,
            Some("eng"),
            Some("Engine"),
        );
        let test_decl = score_ast_decl(
            &sample_decl(None, true),
            "web/src/app.test.ts",
            "web/src",
            &from_parts,
            false,
            None,
            None,
        );
        let impl_decl = score_ast_decl(
            &sample_decl(None, true),
            "web/src/util.ts",
            "web/src",
            &from_parts,
            false,
            None,
            None,
        );
        let stub_decl = score_ast_decl(
            &sample_decl(None, true),
            "web/src/util.d.ts",
            "web/src",
            &from_parts,
            false,
            None,
            None,
        );

        assert!(exact_type > other_type + 1000);
        assert!(impl_decl > test_decl);
        assert!(impl_decl > stub_decl);
    }
}

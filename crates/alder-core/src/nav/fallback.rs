//! Language-scoped ripgrep fallback with same-directory pre-seeding,
//! single-pass `ParsedFile` AST verification, relevance scoring, and
//! memoized import-affinity reference classification.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;

use crate::{Error, Result, paths, worktree};

use super::extract::analyze_parsed;
use super::lang::{
    Lang, MAX_PARSE_BYTES, ParsedFile, is_init_py, is_stub_or_generated, is_test_path,
};
use super::model::{DeclInfo, FileAnalysis};
use super::occurrences::find_occurrences_parsed;
use super::resolve::{ResolverCtx, parent_dir, shared_prefix_len};
use super::text::{clipped_line_text, line_starts};
use super::{
    DefinitionHit, DefinitionSource, NavSymbolKind, ReferenceConfidence, ReferenceHit,
    ReferenceKind,
};

const MAX_DEF_CANDIDATE_FILES: usize = 100;
const MAX_DEF_RESULTS: usize = 80;
const MAX_REF_FILES: usize = 200;
const MAX_REF_HITS: usize = 500;
const MAX_REGEX_LINE_CHARS: usize = 300;

pub struct FallbackDefQuery<'a> {
    pub name: &'a str,
    pub from_path: &'a str,
    pub click_line: u64,
    pub lang: Option<Lang>,
    pub qualifier: Option<&'a str>,
    pub receiver_type: Option<&'a str>,
}

/// Find ranked definition candidates across the worktree.
/// Seeds same-directory files *before* the parallel walk so a huge monorepo never
/// drops nearby definitions due to non-deterministic thread-cap truncation.
pub fn search_definition_candidates(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    q: &FallbackDefQuery<'_>,
    cancel: &AtomicBool,
) -> Result<Vec<DefinitionHit>> {
    let pattern = prefilter_definition_regex(q.name, q.lang);
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(false)
        .case_insensitive(false)
        .build(&pattern)
        .map_err(|e| Error::BadRequest(format!("invalid definition pattern: {e}")))?;

    let from_dir = parent_dir(q.from_path);
    let mut candidate_files = Vec::new();
    let mut seen_files = HashSet::new();

    // Phase 1: deterministically seed same-directory files first (O(log N + k))
    for rel in resolver.direct_files_for_lang(from_dir, q.lang) {
        if let Ok(Some(abs)) = paths::resolve(root, &rel)
            && file_has_match(&matcher, &abs)
            && seen_files.insert(rel.clone())
        {
            candidate_files.push(rel);
        }
    }

    // Phase 2: parallel repo walk for remaining candidate files
    let remaining_cap = MAX_DEF_CANDIDATE_FILES.saturating_sub(candidate_files.len());
    if remaining_cap > 0 {
        let walked = walk_matching_files(root, &matcher, q.lang, remaining_cap, cancel)?;
        for rel in walked {
            if seen_files.insert(rel.clone()) {
                candidate_files.push(rel);
            }
        }
    }

    let from_is_test = is_test_path(q.from_path);
    let from_parts: Vec<&str> = q.from_path.split('/').collect();
    let mut scored: Vec<(i32, DefinitionHit)> = Vec::new();

    for rel in candidate_files {
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        let Ok(Some(abs)) = paths::resolve(root, &rel) else {
            continue;
        };
        let Some(content) = super::lang::read_bounded_source(&abs) else {
            continue;
        };

        if let Some(fl) = Lang::from_path(&rel)
            && let Some(parsed) = ParsedFile::parse(&content, fl, is_init_py(&rel))
        {
            let analysis = analyze_parsed(&parsed);
            for decl in &analysis.declarations {
                if decl.name != q.name || (rel == q.from_path && decl.line == q.click_line) {
                    continue;
                }
                if decl.is_local && rel != q.from_path {
                    continue;
                }
                let score = score_ast_decl(
                    decl,
                    &rel,
                    from_dir,
                    &from_parts,
                    from_is_test,
                    q.qualifier,
                    q.receiver_type,
                );
                let source =
                    if q.receiver_type.is_some() && decl.container.as_deref() == q.receiver_type {
                        DefinitionSource::TypeHint
                    } else if parent_dir(&rel) == from_dir {
                        DefinitionSource::SamePackage
                    } else {
                        DefinitionSource::Workspace
                    };
                scored.push((
                    score,
                    DefinitionHit {
                        path: rel.clone(),
                        line: decl.line,
                        col: decl.col,
                        end_col: decl.end_col,
                        text: decl.text.clone(),
                        kind: decl.kind,
                        container: decl.container.clone(),
                        source,
                    },
                ));
            }
            continue;
        }

        // Regex fallback for non-Tree-sitter languages
        for (idx, line) in content.lines().enumerate() {
            let line_no = idx as u64 + 1;
            if rel == q.from_path && line_no == q.click_line {
                continue;
            }
            let trimmed = line.trim();
            if trimmed.starts_with("//") || trimmed.starts_with('#') || trimmed.starts_with('*') {
                continue;
            }
            if matcher.is_match(line.as_bytes()).unwrap_or(false) {
                let mut score = (shared_prefix_len(&from_parts, &rel) as i32) * 80;
                if parent_dir(&rel) == from_dir {
                    score += 200;
                }
                if is_test_path(&rel) && !from_is_test {
                    score -= 300;
                }
                let text = if line.len() > MAX_REGEX_LINE_CHARS {
                    line.chars().take(MAX_REGEX_LINE_CHARS).collect()
                } else {
                    line.to_owned()
                };
                scored.push((
                    score,
                    DefinitionHit {
                        path: rel.clone(),
                        line: line_no,
                        col: 0,
                        end_col: 0,
                        text,
                        kind: NavSymbolKind::Function,
                        container: None,
                        source: DefinitionSource::Workspace,
                    },
                ));
            }
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.path.cmp(&b.1.path))
            .then_with(|| a.1.line.cmp(&b.1.line))
    });

    let mut seen: HashSet<(String, u64)> = HashSet::new();
    let mut hits = Vec::with_capacity(scored.len().min(MAX_DEF_RESULTS));
    for (_, hit) in scored {
        if seen.insert((hit.path.clone(), hit.line)) {
            hits.push(hit);
            if hits.len() >= MAX_DEF_RESULTS {
                break;
            }
        }
    }
    Ok(hits)
}

pub struct WorkspaceRefQuery<'a> {
    pub lang: Option<Lang>,
    pub from_path: &'a str,
    pub symbol: &'a str,
    pub defined_in: Option<&'a str>,
    pub same_dir_only: bool,
}

pub struct WorkspaceRefResult {
    pub hits: Vec<ReferenceHit>,
    pub total: usize,
    pub truncated: bool,
}

/// AST-verified reference search across a package directory or whole worktree.
/// Parses each matched file once (`ParsedFile`) and reuses memoized `ResolverCtx`.
pub fn search_references_workspace(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    q: &WorkspaceRefQuery<'_>,
    cancel: &AtomicBool,
) -> Result<WorkspaceRefResult> {
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_insensitive(false)
        .word(true)
        .build(q.symbol)
        .map_err(|e| Error::BadRequest(format!("invalid symbol: {e}")))?;

    let mut candidate_files = if q.same_dir_only {
        let dir = parent_dir(q.defined_in.unwrap_or(q.from_path));
        if q.lang == Some(Lang::Go) {
            resolver.go_files_in_dir(dir)
        } else {
            resolver.direct_files_for_lang(dir, q.lang)
        }
    } else {
        walk_matching_files(root, &matcher, q.lang, MAX_REF_FILES, cancel)?
    };

    let mut seen_files: HashSet<String> = candidate_files.iter().cloned().collect();
    for must in [q.defined_in, Some(q.from_path)].into_iter().flatten() {
        if seen_files.insert(must.to_owned()) {
            candidate_files.push(must.to_owned());
        }
    }

    let anchor_path = q.defined_in.unwrap_or(q.from_path);
    let anchor_parts: Vec<&str> = anchor_path.split('/').collect();
    let anchor_dir = parent_dir(anchor_path);

    let mut all_hits: Vec<(u8, usize, ReferenceHit)> = Vec::new();
    let mut truncated = candidate_files.len() >= MAX_REF_FILES;

    for rel in candidate_files {
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        let Ok(Some(abs)) = paths::resolve(root, &rel) else {
            continue;
        };
        let Some(content) = super::lang::read_bounded_source(&abs) else {
            continue;
        };
        let proximity = shared_prefix_len(&anchor_parts, &rel);

        if let Some(fl) = Lang::from_path(&rel) {
            let Some(parsed) = ParsedFile::parse(&content, fl, is_init_py(&rel)) else {
                continue;
            };
            let analysis = analyze_parsed(&parsed);
            let (confidence, extra_aliases) = classify_file_affinity(
                resolver,
                fl,
                &rel,
                q.symbol,
                q.defined_in,
                &analysis,
                anchor_dir,
            );
            let tier_rank = match confidence {
                ReferenceConfidence::Exact => 0u8,
                ReferenceConfidence::Direct => 1u8,
                ReferenceConfidence::Textual => 2u8,
            };

            let mut names: Vec<&str> = vec![q.symbol];
            for al in &extra_aliases {
                if al != q.symbol {
                    names.push(al.as_str());
                }
            }

            let skip_shadows = q.defined_in.is_none_or(|d| d != rel);
            let occs = find_occurrences_parsed(&parsed, &analysis, &names, None, skip_shadows);
            for occ in occs {
                all_hits.push((
                    tier_rank,
                    proximity,
                    ReferenceHit {
                        path: rel.clone(),
                        line: occ.line,
                        col: occ.col,
                        end_col: occ.end_col,
                        text: occ.text,
                        kind: occ.kind,
                        confidence,
                    },
                ));
            }
        } else {
            let starts = line_starts(&content);
            for (idx, line) in content.lines().enumerate() {
                let line_no = idx as u64 + 1;
                let trimmed = line.trim();
                if trimmed.starts_with("//") || trimmed.starts_with('#') {
                    continue;
                }
                if matcher.is_match(line.as_bytes()).unwrap_or(false) {
                    let col = line
                        .find(q.symbol)
                        .map(|b| line[..b].encode_utf16().count() as u32)
                        .unwrap_or(0);
                    let end_col = col + q.symbol.encode_utf16().count() as u32;
                    let conf = if q.defined_in == Some(rel.as_str()) {
                        ReferenceConfidence::Exact
                    } else {
                        ReferenceConfidence::Textual
                    };
                    let tier_rank = if conf == ReferenceConfidence::Exact {
                        0
                    } else {
                        2
                    };
                    all_hits.push((
                        tier_rank,
                        proximity,
                        ReferenceHit {
                            path: rel.clone(),
                            line: line_no,
                            col,
                            end_col,
                            text: clipped_line_text(&content, &starts, line_no),
                            kind: ReferenceKind::Reference,
                            confidence: conf,
                        },
                    ));
                }
            }
        }
    }

    all_hits.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| a.2.path.cmp(&b.2.path))
            .then_with(|| a.2.line.cmp(&b.2.line))
            .then_with(|| a.2.col.cmp(&b.2.col))
    });

    let total = all_hits.len();
    if total > MAX_REF_HITS {
        truncated = true;
    }
    let hits = all_hits
        .into_iter()
        .take(MAX_REF_HITS)
        .map(|(_, _, h)| h)
        .collect();

    Ok(WorkspaceRefResult {
        hits,
        total,
        truncated,
    })
}

fn walk_matching_files(
    root: &Path,
    matcher: &grep_regex::RegexMatcher,
    lang: Option<Lang>,
    max_files: usize,
    cancel: &AtomicBool,
) -> Result<Vec<String>> {
    let found: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let file_count = AtomicUsize::new(0);

    WalkBuilder::new(root)
        .hidden(false)
        .follow_links(false)
        .require_git(worktree::in_repository(root))
        .max_filesize(Some(MAX_PARSE_BYTES as u64))
        .filter_entry(|e| e.file_name() != ".git")
        .build_parallel()
        .run(|| {
            let matcher = matcher.clone();
            let mut searcher = SearcherBuilder::new()
                .binary_detection(BinaryDetection::quit(0))
                .line_number(true)
                .build();
            let found = &found;
            let file_count = &file_count;
            Box::new(move |item| {
                if cancel.load(Ordering::Relaxed) || file_count.load(Ordering::Relaxed) >= max_files
                {
                    return WalkState::Quit;
                }
                let Ok(entry) = item else {
                    return WalkState::Continue;
                };
                if !entry.file_type().is_some_and(|t| t.is_file()) {
                    return WalkState::Continue;
                }
                let Some(rel) = paths::to_rel(root, entry.path()) else {
                    return WalkState::Continue;
                };
                if let Some(l) = lang
                    && !l.matches_path(&rel)
                {
                    return WalkState::Continue;
                }
                let mut hit = false;
                let _ = searcher.search_path(
                    &matcher,
                    entry.path(),
                    UTF8(|_, _| {
                        hit = true;
                        Ok(false)
                    }),
                );
                if hit {
                    let prev = file_count.fetch_add(1, Ordering::Relaxed);
                    if prev < max_files {
                        found.lock().push(rel);
                    }
                }
                WalkState::Continue
            })
        });

    if cancel.load(Ordering::Relaxed) {
        return Err(Error::BadRequest("cancelled".into()));
    }
    Ok(found.into_inner())
}

fn file_has_match(matcher: &grep_regex::RegexMatcher, abs: &Path) -> bool {
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(0))
        .line_number(true)
        .build();
    let mut hit = false;
    let _ = searcher.search_path(
        matcher,
        abs,
        UTF8(|_, _| {
            hit = true;
            Ok(false)
        }),
    );
    hit
}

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

fn prefilter_definition_regex(name: &str, lang: Option<Lang>) -> String {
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

fn classify_file_affinity(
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

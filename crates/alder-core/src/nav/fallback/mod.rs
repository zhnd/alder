//! Language-scoped ripgrep fallback with same-directory pre-seeding,
//! single-pass `ParsedFile` AST verification, relevance scoring, and
//! memoized import-affinity reference classification.

mod scoring;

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

use self::scoring::{classify_file_affinity, prefilter_definition_regex, score_ast_decl};
use super::extract::analyze_parsed;
use super::lang::{
    Lang, MAX_PARSE_BYTES, ParsedFile, is_init_py, is_test_path, read_bounded_source,
};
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
        let Some(content) = read_bounded_source(&abs) else {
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
        let Some(content) = read_bounded_source(&abs) else {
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

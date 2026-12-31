//! Workspace reference lookup powered by ripgrep + Tree-sitter comment/string filtering
//! and `tree-sitter-tags` definition classification.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;

use crate::pathlist::PathList;
use crate::{Error, Result, paths, worktree};

use super::cursor::{CursorTarget, clean_fallback_token, inspect_cursor, is_member_property};
use super::definition::load_source;
use super::lang::{
    Lang, MAX_PARSE_BYTES, clip_line, extract_tags, is_comment_or_string, is_import_node,
    line_col_utf16_to_byte, line_starts, parse_tree, read_bounded_source,
};
use super::locals::find_local_decl;
use super::resolve::{ResolverCtx, extract_import_specifiers, shared_prefix_len};
use super::{
    NavRequest, ReferenceConfidence, ReferenceHit, ReferenceKind, ReferenceScope, ReferencesResult,
};

const MAX_REF_FILES: usize = 200;
const MAX_REF_HITS: usize = 500;

pub fn find_references(
    root: &Path,
    path_list: &PathList,
    req: &NavRequest,
    cancel: &AtomicBool,
) -> Result<ReferencesResult> {
    let started = Instant::now();
    let elapsed = || started.elapsed().as_millis() as u64;
    let resolver = ResolverCtx::new(root, path_list);
    let lang = Lang::from_path(&req.path);
    let source = load_source(root, req)?;

    let (symbol, local_scope) = if let (Some(l), Some(src)) = (lang, source.as_deref())
        && req.line > 0
        && let Some(tree) = parse_tree(src, l)
    {
        let starts = line_starts(src);
        let byte = line_col_utf16_to_byte(src, &starts, req.line, req.col).unwrap_or(0);
        match inspect_cursor(tree.root_node(), src, l, byte) {
            CursorTarget::Symbol {
                name,
                byte,
                is_member,
            } => {
                let local = (!is_member)
                    .then(|| find_local_decl(&tree, src, l, &name, byte))
                    .flatten()
                    .filter(|d| d.is_local);
                (name, local.map(|d| (tree, d)))
            }
            CursorTarget::None | CursorTarget::ImportPath(_) => {
                return Ok(ReferencesResult {
                    token: String::new(),
                    scope: ReferenceScope::Workspace,
                    defined_in: None,
                    hits: Vec::new(),
                    total: 0,
                    truncated: false,
                    elapsed_ms: elapsed(),
                });
            }
        }
    } else {
        (clean_fallback_token(req.token.as_deref()), None)
    };

    if symbol.is_empty() {
        return Ok(ReferencesResult {
            token: String::new(),
            scope: ReferenceScope::Workspace,
            defined_in: None,
            hits: Vec::new(),
            total: 0,
            truncated: false,
            elapsed_ms: elapsed(),
        });
    }

    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_insensitive(false)
        .word(true)
        .build(&symbol)
        .map_err(|e| Error::BadRequest(format!("invalid symbol: {e}")))?;

    // Local variable / parameter -> restrict strictly to its enclosing lexical scope in this file
    if let (Some((tree, decl)), Some(src)) = (local_scope, source.as_deref()) {
        let hits = collect_local_references(&req.path, src, &tree, &matcher, &decl);
        let total = hits.len();
        return Ok(ReferencesResult {
            token: symbol,
            scope: ReferenceScope::Local,
            defined_in: Some(req.path.clone()),
            hits,
            total,
            truncated: false,
            elapsed_ms: elapsed(),
        });
    }

    // Detect if the symbol is defined in the current file or a directly imported file
    let defined_in = detect_defined_in(
        root,
        &resolver,
        &req.path,
        lang,
        source.as_deref(),
        &symbol,
        cancel,
    );

    let found_files: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let file_count = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);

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
            let (found_files, file_count, truncated) = (&found_files, &file_count, &truncated);
            Box::new(move |item| {
                if cancel.load(Ordering::Relaxed) {
                    return WalkState::Quit;
                }
                if file_count.load(Ordering::Relaxed) >= MAX_REF_FILES {
                    truncated.store(true, Ordering::Relaxed);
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
                if !lang.is_none_or(|l| l.matches_path(&rel)) {
                    return WalkState::Continue;
                }
                let mut matched = false;
                let _ = searcher.search_path(
                    &matcher,
                    entry.path(),
                    UTF8(|_, _| {
                        if cancel.load(Ordering::Relaxed) {
                            return Ok(false);
                        }
                        matched = true;
                        Ok(false)
                    }),
                );
                if matched {
                    if file_count.fetch_add(1, Ordering::Relaxed) < MAX_REF_FILES {
                        found_files.lock().push(rel);
                    } else {
                        truncated.store(true, Ordering::Relaxed);
                    }
                }
                WalkState::Continue
            })
        });

    if cancel.load(Ordering::Relaxed) {
        return Err(Error::BadRequest("cancelled".into()));
    }

    let mut files = found_files.into_inner();
    files.sort_by(|a, b| {
        let rank = |p: &str| {
            if defined_in.as_deref() == Some(p) {
                0
            } else if p == req.path {
                1
            } else {
                2
            }
        };
        rank(a)
            .cmp(&rank(b))
            .then_with(|| shared_prefix_len(b, &req.path).cmp(&shared_prefix_len(a, &req.path)))
            .then_with(|| a.cmp(b))
    });

    let mut hits: Vec<ReferenceHit> = Vec::new();
    let mut hit_truncated = truncated.load(Ordering::Relaxed);

    for rel in files {
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        let file_src_owned;
        let file_src = if rel == req.path
            && let Some(s) = source.as_deref()
        {
            s
        } else {
            let Ok(Some(abs)) = paths::resolve(root, &rel) else {
                continue;
            };
            let Some(s) = read_bounded_source(&abs) else {
                continue;
            };
            file_src_owned = s;
            &file_src_owned
        };

        let file_hits = collect_file_references(
            &rel,
            file_src,
            &symbol,
            &matcher,
            &resolver,
            defined_in.as_deref(),
            &req.path,
            cancel,
        );
        for hit in file_hits {
            hits.push(hit);
            if hits.len() >= MAX_REF_HITS {
                hit_truncated = true;
                break;
            }
        }
        if hits.len() >= MAX_REF_HITS {
            break;
        }
    }

    hits.sort_by(|a, b| {
        confidence_rank(a.confidence)
            .cmp(&confidence_rank(b.confidence))
            .then_with(|| a.path.cmp(&b.path))
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.col.cmp(&b.col))
    });

    let total = hits.len();
    Ok(ReferencesResult {
        token: symbol,
        scope: ReferenceScope::Workspace,
        defined_in,
        hits,
        total,
        truncated: hit_truncated,
        elapsed_ms: elapsed(),
    })
}

#[allow(clippy::too_many_arguments)]
fn collect_file_references(
    rel: &str,
    source: &str,
    symbol: &str,
    matcher: &grep_regex::RegexMatcher,
    resolver: &ResolverCtx<'_>,
    defined_in: Option<&str>,
    origin_path: &str,
    cancel: &AtomicBool,
) -> Vec<ReferenceHit> {
    let file_lang = Lang::from_path(rel);
    let tree = file_lang.and_then(|l| parse_tree(source, l));
    let def_ranges: HashSet<(usize, usize)> = file_lang
        .map(|l| {
            extract_tags(source, l, Some(cancel))
                .into_iter()
                .filter(|t| t.is_definition && t.name == symbol)
                .map(|t| (t.name_range.start, t.name_range.end))
                .collect()
        })
        .unwrap_or_default();

    let confidence = if defined_in == Some(rel) || (defined_in.is_none() && rel == origin_path) {
        ReferenceConfidence::Exact
    } else if let (Some(def_path), Some(l), Some(t)) = (defined_in, file_lang, tree.as_ref()) {
        let imports_def = extract_import_specifiers(t, source, l).iter().any(|spec| {
            resolver.resolve_specifier(Some(l), rel, spec).as_deref() == Some(def_path)
        });
        if imports_def {
            ReferenceConfidence::Direct
        } else {
            ReferenceConfidence::Textual
        }
    } else {
        ReferenceConfidence::Textual
    };

    let starts = line_starts(source);
    let mut out = Vec::new();

    for (line_idx, &line_start) in starts.iter().enumerate() {
        let line_end = starts.get(line_idx + 1).copied().unwrap_or(source.len());
        let line = source[line_start..line_end].trim_end_matches(['\n', '\r']);
        if line.is_empty() {
            continue;
        }
        let mut line_matches = Vec::new();
        let _ = matcher.find_iter(line.as_bytes(), |m| {
            line_matches.push((m.start(), m.end()));
            true
        });
        if line_matches.is_empty() {
            continue;
        }
        let clipped = clip_line(line);
        for (m_start, m_end) in line_matches {
            let abs_start = line_start + m_start;
            let abs_end = line_start + m_end;
            let kind = if let Some(t) = tree.as_ref() {
                let Some(node) = t.root_node().descendant_for_byte_range(abs_start, abs_end) else {
                    continue;
                };
                if is_comment_or_string(node) {
                    continue;
                }
                if def_ranges.contains(&(abs_start, abs_end)) {
                    ReferenceKind::Definition
                } else if is_import_node(node) {
                    ReferenceKind::Import
                } else {
                    ReferenceKind::Reference
                }
            } else {
                ReferenceKind::Reference
            };
            let col = line[..m_start].encode_utf16().count() as u32;
            let end_col = line[..m_end].encode_utf16().count() as u32;
            out.push(ReferenceHit {
                path: rel.to_owned(),
                line: line_idx as u64 + 1,
                col,
                end_col,
                text: clipped.clone(),
                kind,
                confidence,
            });
        }
    }
    out
}

fn detect_defined_in(
    root: &Path,
    resolver: &ResolverCtx<'_>,
    from_path: &str,
    lang: Option<Lang>,
    source: Option<&str>,
    symbol: &str,
    cancel: &AtomicBool,
) -> Option<String> {
    let (l, src) = (lang?, source?);
    if extract_tags(src, l, Some(cancel))
        .iter()
        .any(|t| t.is_definition && t.name == symbol)
    {
        return Some(from_path.to_owned());
    }
    let tree = parse_tree(src, l)?;
    for spec in extract_import_specifiers(&tree, src, l)
        .into_iter()
        .take(24)
    {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        let Some(rel) = resolver.resolve_specifier(Some(l), from_path, &spec) else {
            continue;
        };
        let Some(target_lang) = Lang::from_path(&rel) else {
            continue;
        };
        let Ok(Some(abs)) = paths::resolve(root, &rel) else {
            continue;
        };
        let Some(target_src) = read_bounded_source(&abs) else {
            continue;
        };
        if extract_tags(&target_src, target_lang, Some(cancel))
            .iter()
            .any(|t| t.is_definition && t.name == symbol)
        {
            return Some(rel);
        }
    }
    None
}

fn collect_local_references(
    rel: &str,
    source: &str,
    tree: &tree_sitter::Tree,
    matcher: &grep_regex::RegexMatcher,
    decl: &super::locals::LocalDecl,
) -> Vec<ReferenceHit> {
    let starts = line_starts(source);
    let mut out = Vec::new();
    for (line_idx, &line_start) in starts.iter().enumerate() {
        let line_end = starts.get(line_idx + 1).copied().unwrap_or(source.len());
        if line_end <= decl.scope_range.start || line_start >= decl.scope_range.end {
            continue;
        }
        let line = source[line_start..line_end].trim_end_matches(['\n', '\r']);
        if line.is_empty() {
            continue;
        }
        let mut line_matches = Vec::new();
        let _ = matcher.find_iter(line.as_bytes(), |m| {
            line_matches.push((m.start(), m.end()));
            true
        });
        if line_matches.is_empty() {
            continue;
        }
        let clipped = clip_line(line);
        for (m_start, m_end) in line_matches {
            let abs_start = line_start + m_start;
            let abs_end = line_start + m_end;
            if abs_start < decl.scope_range.start || abs_end > decl.scope_range.end {
                continue;
            }
            let Some(node) = tree
                .root_node()
                .descendant_for_byte_range(abs_start, abs_end)
            else {
                continue;
            };
            if is_comment_or_string(node) || is_member_property(node) {
                continue;
            }
            let kind = if abs_start == decl.name_range.start && abs_end == decl.name_range.end {
                ReferenceKind::Definition
            } else {
                ReferenceKind::Reference
            };
            let col = line[..m_start].encode_utf16().count() as u32;
            let end_col = line[..m_end].encode_utf16().count() as u32;
            out.push(ReferenceHit {
                path: rel.to_owned(),
                line: line_idx as u64 + 1,
                col,
                end_col,
                text: clipped.clone(),
                kind,
                confidence: ReferenceConfidence::Exact,
            });
        }
    }
    out
}

fn confidence_rank(c: ReferenceConfidence) -> u8 {
    match c {
        ReferenceConfidence::Exact => 0,
        ReferenceConfidence::Direct => 1,
        ReferenceConfidence::Textual => 2,
    }
}

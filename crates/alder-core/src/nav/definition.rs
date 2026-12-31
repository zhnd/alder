//! Go-to-definition powered by `tree-sitter-tags`, `oxc_resolver`, and ripgrep.
//!
//! Resolution order:
//! 1. Import path click / Rust `mod foo;` -> resolve file directly (`oxc_resolver` / path lookup).
//! 2. Same-file `tree-sitter-tags` definition (or `on_declaration: true` when clicking a def).
//! 3. Directly imported files parsed with `tree-sitter-tags`.
//! 4. Language-scoped ripgrep (same-directory seeded first) + `tree-sitter-tags` verification.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;

use crate::pathlist::PathList;
use crate::{Error, Result, paths, worktree};

use super::cursor::{CursorTarget, clean_fallback_token, inspect_cursor};
use super::lang::{
    Lang, MAX_PARSE_BYTES, TagInfo, clip_line, extract_tags, is_stub_or_generated, is_test_path,
    line_col_utf16_to_byte, line_starts, parse_tree, read_bounded_source,
};
use super::locals::{LocalDecl, find_local_decl};
use super::resolve::{ResolverCtx, extract_import_specifiers, parent_dir, shared_prefix_len};
use super::{DefinitionHit, DefinitionResult, DefinitionSource, NavRequest, NavSymbolKind};

const MAX_IMPORT_FILES: usize = 32;
const MAX_CANDIDATE_FILES: usize = 100;
const MAX_RESULTS: usize = 80;

pub fn goto_definition(
    root: &Path,
    path_list: &PathList,
    req: &NavRequest,
    cancel: &AtomicBool,
) -> Result<DefinitionResult> {
    let started = Instant::now();
    let elapsed = || started.elapsed().as_millis() as u64;
    let resolver = ResolverCtx::new(root, path_list);
    let lang = Lang::from_path(&req.path);
    let source = load_source(root, req)?;

    let (token, cursor_byte, is_member, parsed_tree, import_specs) = if let (Some(l), Some(src)) =
        (lang, source.as_deref())
        && req.line > 0
        && let Some(tree) = parse_tree(src, l)
    {
        let starts = line_starts(src);
        let byte = line_col_utf16_to_byte(src, &starts, req.line, req.col).unwrap_or(0);
        match inspect_cursor(tree.root_node(), src, l, byte) {
            CursorTarget::None => {
                return Ok(DefinitionResult {
                    token: String::new(),
                    hits: Vec::new(),
                    on_declaration: false,
                    elapsed_ms: elapsed(),
                });
            }
            CursorTarget::ImportPath(spec) => {
                let hits = resolver
                    .resolve_specifier(Some(l), &req.path, &spec)
                    .into_iter()
                    .map(file_hit)
                    .collect();
                return Ok(DefinitionResult {
                    token: spec,
                    hits,
                    on_declaration: false,
                    elapsed_ms: elapsed(),
                });
            }
            CursorTarget::Symbol {
                name,
                byte,
                is_member,
            } => {
                let specs = extract_import_specifiers(&tree, src, l);
                (name, Some(byte), is_member, Some(tree), specs)
            }
        }
    } else {
        let tok = clean_fallback_token(req.token.as_deref());
        if tok.is_empty() {
            return Ok(DefinitionResult {
                token: String::new(),
                hits: Vec::new(),
                on_declaration: false,
                elapsed_ms: elapsed(),
            });
        }
        // Fallback: if the clicked token looks like a path string, resolve directly
        if (tok.contains('/') || tok.starts_with('.'))
            && let Some(found) = resolver.resolve_specifier(lang, &req.path, &tok)
        {
            return Ok(DefinitionResult {
                token: tok,
                hits: vec![file_hit(found)],
                on_declaration: false,
                elapsed_ms: elapsed(),
            });
        }
        (tok, None, false, None, Vec::new())
    };

    // 0. Enclosing block/function local variable or parameter (shadows outer declarations)
    let local_decl = if !is_member
        && let (Some(l), Some(src), Some(tree), Some(byte)) =
            (lang, source.as_deref(), parsed_tree.as_ref(), cursor_byte)
    {
        find_local_decl(tree, src, l, &token, byte)
    } else {
        None
    };
    if let (Some(local), Some(byte)) = (local_decl.as_ref().filter(|d| d.is_local), cursor_byte) {
        let on_decl = local.name_range.start <= byte && byte <= local.name_range.end;
        return Ok(DefinitionResult {
            token,
            hits: vec![local_to_hit(&req.path, local)],
            on_declaration: on_decl,
            elapsed_ms: elapsed(),
        });
    }

    // 1. Same-file `tree-sitter-tags` check (and detect clicking directly on a declaration)
    if let (Some(l), Some(src)) = (lang, source.as_deref()) {
        let local_tags = extract_tags(src, l, Some(cancel));
        let local_defs: Vec<&TagInfo> = local_tags
            .iter()
            .filter(|t| t.is_definition && t.name == token)
            .collect();
        if let Some(byte) = cursor_byte
            && let Some(on_def) = local_defs
                .iter()
                .find(|t| t.name_range.start <= byte && byte <= t.name_range.end)
        {
            return Ok(DefinitionResult {
                token,
                hits: vec![tag_to_hit(&req.path, on_def, DefinitionSource::Local)],
                on_declaration: true,
                elapsed_ms: elapsed(),
            });
        }
        if !local_defs.is_empty() {
            return Ok(DefinitionResult {
                token,
                hits: local_defs
                    .into_iter()
                    .map(|t| tag_to_hit(&req.path, t, DefinitionSource::Local))
                    .collect(),
                on_declaration: false,
                elapsed_ms: elapsed(),
            });
        }

        // 1b. File-level plain variable/constant not captured by `tree-sitter-tags`
        if let (Some(top_var), Some(byte)) = (local_decl.as_ref(), cursor_byte) {
            let on_decl = top_var.name_range.start <= byte && byte <= top_var.name_range.end;
            return Ok(DefinitionResult {
                token,
                hits: vec![local_to_hit(&req.path, top_var)],
                on_declaration: on_decl,
                elapsed_ms: elapsed(),
            });
        }

        // 2. Directly imported files (resolved via `oxc_resolver` / path lookup)
        let mut import_hits = Vec::new();
        let mut checked_imports = HashSet::new();
        for spec in import_specs.iter().take(MAX_IMPORT_FILES) {
            if cancel.load(Ordering::Relaxed) {
                return Err(Error::BadRequest("cancelled".into()));
            }
            let Some(rel) = resolver.resolve_specifier(Some(l), &req.path, spec) else {
                continue;
            };
            if rel == req.path || !checked_imports.insert(rel.clone()) {
                continue;
            }
            let Some(target_lang) = Lang::from_path(&rel) else {
                continue;
            };
            let Ok(Some(abs)) = paths::resolve(root, &rel) else {
                continue;
            };
            let Some(target_src) = read_bounded_source(&abs) else {
                continue;
            };
            for tag in extract_tags(&target_src, target_lang, Some(cancel)) {
                if tag.is_definition && tag.name == token {
                    import_hits.push(tag_to_hit(&rel, &tag, DefinitionSource::Import));
                }
            }
        }
        if !import_hits.is_empty() {
            return Ok(DefinitionResult {
                token,
                hits: import_hits,
                on_declaration: false,
                elapsed_ms: elapsed(),
            });
        }
    }

    // 3. Language-scoped ripgrep + `tree-sitter-tags` verification
    let hits = workspace_definition_search(root, path_list, &req.path, &token, lang, cancel)?;
    Ok(DefinitionResult {
        token,
        hits,
        on_declaration: false,
        elapsed_ms: elapsed(),
    })
}

pub(super) fn load_source(root: &Path, req: &NavRequest) -> Result<Option<String>> {
    if let Some(c) = &req.content {
        return Ok(Some(c.clone()));
    }
    let Some(abs) = paths::resolve(root, &req.path)? else {
        return Ok(None);
    };
    Ok(read_bounded_source(&abs))
}

fn workspace_definition_search(
    root: &Path,
    path_list: &PathList,
    from_path: &str,
    token: &str,
    lang: Option<Lang>,
    cancel: &AtomicBool,
) -> Result<Vec<DefinitionHit>> {
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_insensitive(false)
        .word(true)
        .build(token)
        .map_err(|e| Error::BadRequest(format!("invalid symbol: {e}")))?;

    // Seed same-directory files first so huge monorepos never miss nearby definitions.
    let mut candidate_files: Vec<String> = Vec::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(0))
        .line_number(true)
        .build();
    let same_dir = parent_dir(from_path);
    for rel in path_list.direct_files_in_dir(same_dir) {
        if rel == from_path || !lang.is_none_or(|l| l.matches_path(rel)) {
            continue;
        }
        if let Ok(Some(abs)) = paths::resolve(root, rel)
            && file_contains_match(&mut searcher, &matcher, &abs, cancel)
        {
            seen_files.insert(rel.to_owned());
            candidate_files.push(rel.to_owned());
            if candidate_files.len() >= MAX_CANDIDATE_FILES {
                break;
            }
        }
    }

    if candidate_files.len() < MAX_CANDIDATE_FILES {
        let found: Mutex<Vec<String>> = Mutex::new(Vec::new());
        let count = AtomicUsize::new(candidate_files.len());
        let seen_ref = &seen_files;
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
                let (found, count) = (&found, &count);
                Box::new(move |item| {
                    if cancel.load(Ordering::Relaxed)
                        || count.load(Ordering::Relaxed) >= MAX_CANDIDATE_FILES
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
                    if rel == from_path
                        || seen_ref.contains(&rel)
                        || !lang.is_none_or(|l| l.matches_path(&rel))
                    {
                        return WalkState::Continue;
                    }
                    if file_contains_match(&mut searcher, &matcher, entry.path(), cancel)
                        && count.fetch_add(1, Ordering::Relaxed) < MAX_CANDIDATE_FILES
                    {
                        found.lock().push(rel);
                    }
                    WalkState::Continue
                })
            });
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        candidate_files.extend(found.into_inner());
    }

    let mut scored: Vec<(i32, DefinitionHit)> = Vec::new();
    for rel in candidate_files {
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        let Ok(Some(abs)) = paths::resolve(root, &rel) else {
            continue;
        };
        let Some(src) = read_bounded_source(&abs) else {
            continue;
        };
        if let Some(file_lang) = Lang::from_path(&rel) {
            for tag in extract_tags(&src, file_lang, Some(cancel)) {
                if tag.is_definition && tag.name == token {
                    let score = rank_candidate(&rel, from_path, tag.kind);
                    scored.push((score, tag_to_hit(&rel, &tag, DefinitionSource::Workspace)));
                }
            }
        } else {
            // Regex fallback for non-Tree-sitter files
            for (idx, line) in src.lines().enumerate() {
                if line_looks_like_def(line, token)
                    && let Some(byte_col) = line.find(token)
                {
                    let col = line[..byte_col].encode_utf16().count() as u32;
                    let end_col = col + token.encode_utf16().count() as u32;
                    let score = rank_candidate(&rel, from_path, NavSymbolKind::Function);
                    scored.push((
                        score,
                        DefinitionHit {
                            path: rel.clone(),
                            line: idx as u64 + 1,
                            col,
                            end_col,
                            text: clip_line(line),
                            kind: NavSymbolKind::Function,
                            container: None,
                            source: DefinitionSource::Workspace,
                        },
                    ));
                    break;
                }
            }
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.path.cmp(&b.1.path))
            .then_with(|| a.1.line.cmp(&b.1.line))
    });
    scored.truncate(MAX_RESULTS);
    Ok(scored.into_iter().map(|(_, hit)| hit).collect())
}

fn file_contains_match(
    searcher: &mut grep_searcher::Searcher,
    matcher: &grep_regex::RegexMatcher,
    path: &Path,
    cancel: &AtomicBool,
) -> bool {
    let mut matched = false;
    let _ = searcher.search_path(
        matcher,
        path,
        UTF8(|_, _| {
            if cancel.load(Ordering::Relaxed) {
                return Ok(false);
            }
            matched = true;
            Ok(false)
        }),
    );
    matched
}

fn rank_candidate(rel: &str, from_path: &str, kind: NavSymbolKind) -> i32 {
    let mut score = (shared_prefix_len(rel, from_path) as i32) * 20;
    if parent_dir(rel) == parent_dir(from_path) {
        score += 50;
    }
    if is_test_path(rel) {
        score -= 40;
    }
    if is_stub_or_generated(rel) {
        score -= 30;
    }
    if matches!(
        kind,
        NavSymbolKind::Function
            | NavSymbolKind::Class
            | NavSymbolKind::Struct
            | NavSymbolKind::Trait
            | NavSymbolKind::Interface
            | NavSymbolKind::Type
    ) {
        score += 10;
    }
    score
}

fn line_looks_like_def(line: &str, token: &str) -> bool {
    let t = line.trim_start();
    let prefixes = [
        "fn ",
        "pub fn ",
        "def ",
        "func ",
        "function ",
        "class ",
        "struct ",
        "enum ",
        "interface ",
        "type ",
        "const ",
    ];
    prefixes.iter().any(|p| t.starts_with(p)) && t.contains(token)
}

fn local_to_hit(path: &str, decl: &LocalDecl) -> DefinitionHit {
    DefinitionHit {
        path: path.to_owned(),
        line: decl.line,
        col: decl.col,
        end_col: decl.end_col,
        text: decl.text.clone(),
        kind: decl.kind,
        container: None,
        source: DefinitionSource::Local,
    }
}

fn tag_to_hit(path: &str, tag: &TagInfo, source: DefinitionSource) -> DefinitionHit {
    DefinitionHit {
        path: path.to_owned(),
        line: tag.line,
        col: tag.col,
        end_col: tag.end_col,
        text: tag.text.clone(),
        kind: tag.kind,
        container: None,
        source,
    }
}

fn file_hit(path: String) -> DefinitionHit {
    DefinitionHit {
        path,
        line: 1,
        col: 0,
        end_col: 0,
        text: String::new(),
        kind: NavSymbolKind::File,
        container: None,
        source: DefinitionSource::Import,
    }
}

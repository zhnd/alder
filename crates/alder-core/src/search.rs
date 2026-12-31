//! Content search across a worktree, built on ripgrep's own libraries
//! (`ignore` parallel walker + `grep-searcher` + `grep-regex`).
//!
//! Honors every .gitignore level, skips binaries and large files, stops at a
//! result cap, filters paths in Rust *before* the cap is counted, optionally
//! restricts to changed files only, and polls a cancel flag so an abandoned
//! search stops burning CPU.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::{Error, Result, paths, worktree};

const MAX_MATCHES: usize = 5_000;
const MAX_MATCHES_PER_FILE: usize = 200;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Long lines (minified bundles) are cut around the first match.
const MAX_LINE_CHARS: usize = 300;

#[derive(Debug, Deserialize)]
pub struct SearchQuery {
    pub q: String,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    /// Limit the search to this root-relative folder ("Find in Folder").
    #[serde(default)]
    pub dir: Option<String>,
    /// Space/comma-separated include/exclude path tokens (prefix `!` to exclude, `*` as wildcard).
    #[serde(default)]
    pub path_filter: Option<String>,
    /// When true, search only working-tree changed files (handled by `Alder::search`).
    #[serde(default)]
    pub changed_only: bool,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct LineMatch {
    /// 1-based.
    pub line: u64,
    pub text: String,
    /// `[start, end)` in UTF-16 code units of `text`, ready for JS `slice`.
    pub ranges: Vec<[u32; 2]>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FileMatches {
    pub path: String,
    pub matches: Vec<LineMatch>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct SearchResult {
    pub files: Vec<FileMatches>,
    pub total_matches: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

/// Parsed include/exclude path filter backed by `globset`.
struct PathFilter {
    include: Option<GlobSet>,
    exclude: Option<GlobSet>,
}

impl PathFilter {
    fn parse(raw: Option<&str>) -> Option<Self> {
        let text = raw?.trim();
        if text.is_empty() {
            return None;
        }
        let mut inc_builder = GlobSetBuilder::new();
        let mut exc_builder = GlobSetBuilder::new();
        let mut has_inc = false;
        let mut has_exc = false;

        for tok in split_filter_tokens(text) {
            let t = tok.trim();
            if t.is_empty() {
                continue;
            }
            let (is_exc, pat) = match t.strip_prefix('!') {
                Some(rest) if !rest.is_empty() => (true, rest),
                Some(_) => continue,
                None => (false, t),
            };
            let glob = compile_token_glob(pat);
            if is_exc {
                exc_builder.add(glob);
                has_exc = true;
            } else {
                inc_builder.add(glob);
                has_inc = true;
            }
        }
        if !has_inc && !has_exc {
            return None;
        }
        Some(Self {
            include: has_inc.then(|| inc_builder.build().ok()).flatten(),
            exclude: has_exc.then(|| exc_builder.build().ok()).flatten(),
        })
    }

    fn matches(&self, rel_path: &str) -> bool {
        if let Some(inc) = &self.include
            && !inc.is_match(rel_path)
        {
            return false;
        }
        if let Some(exc) = &self.exclude
            && exc.is_match(rel_path)
        {
            return false;
        }
        true
    }
}

/// Split filter tokens on whitespace or top-level commas (preserving commas inside `{a,b}` globs).
fn split_filter_tokens(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut depth = 0usize;
    for (idx, ch) in text.char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => depth = depth.saturating_sub(1),
            c if (c.is_whitespace() || (c == ',' && depth == 0)) => {
                if idx > start {
                    out.push(&text[start..idx]);
                }
                start = idx + ch.len_utf8();
            }
            _ => {}
        }
    }
    if start < text.len() {
        out.push(&text[start..]);
    }
    out
}

/// Compile one user-typed path filter token into a case-insensitive `globset::Glob`:
/// plain tokens without glob metacharacters match as substrings (`*token*`), while
/// glob tokens without a leading wildcard or `/` also match inside subdirectories (`**/token`).
fn compile_token_glob(raw: &str) -> globset::Glob {
    let has_meta = raw.contains(['*', '?', '[', '{']);
    let expr = if !has_meta {
        format!("*{raw}*")
    } else if raw.starts_with('*') || raw.starts_with('/') {
        raw.trim_start_matches('/').to_owned()
    } else {
        format!("**/{raw}")
    };
    GlobBuilder::new(&expr)
        .case_insensitive(true)
        .build()
        .unwrap_or_else(|_| {
            // Fall back to escaped substring match when the user types an incomplete glob like `[`
            let mut escaped = String::with_capacity(raw.len() + 2);
            escaped.push('*');
            for ch in raw.chars() {
                if matches!(ch, '*' | '?' | '[' | ']' | '{' | '}' | '\\') {
                    escaped.push('\\');
                }
                escaped.push(ch);
            }
            escaped.push('*');
            GlobBuilder::new(&escaped)
                .case_insensitive(true)
                .backslash_escape(true)
                .build()
                .expect("escaped glob is always valid")
        })
}

pub fn search(root: &Path, query: &SearchQuery, cancel: &AtomicBool) -> Result<SearchResult> {
    search_inner(root, query, None, cancel)
}

/// Search only within an explicit list of root-relative file paths (e.g. working-tree changes).
pub fn search_in_paths(
    root: &Path,
    query: &SearchQuery,
    only_paths: &[String],
    cancel: &AtomicBool,
) -> Result<SearchResult> {
    search_inner(root, query, Some(only_paths), cancel)
}

fn search_inner(
    root: &Path,
    query: &SearchQuery,
    only_paths: Option<&[String]>,
    cancel: &AtomicBool,
) -> Result<SearchResult> {
    let started = Instant::now();
    if query.q.is_empty() {
        return Ok(SearchResult {
            files: vec![],
            total_matches: 0,
            truncated: false,
            elapsed_ms: 0,
        });
    }
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(!query.regex)
        .case_insensitive(!query.case_sensitive)
        .word(query.whole_word)
        .build(&query.q)
        .map_err(|e| Error::BadRequest(format!("invalid pattern: {e}")))?;

    let path_filter = PathFilter::parse(query.path_filter.as_deref());
    let dir_prefix = query
        .dir
        .as_deref()
        .map(|d| d.trim_matches('/'))
        .filter(|d| !d.is_empty());

    // Fast path: search an explicit list of changed files directly without walking the whole tree
    if let Some(list) = only_paths {
        let mut searcher = SearcherBuilder::new()
            .binary_detection(BinaryDetection::quit(0))
            .line_number(true)
            .build();
        let mut files = Vec::new();
        let mut total = 0usize;
        let mut truncated = false;
        for rel in list {
            if cancel.load(Ordering::Relaxed) {
                return Err(Error::BadRequest("cancelled".into()));
            }
            if let Some(dir) = dir_prefix
                && !rel.starts_with(&format!("{dir}/"))
                && rel != dir
            {
                continue;
            }
            if let Some(pf) = &path_filter
                && !pf.matches(rel)
            {
                continue;
            }
            let Ok(Some(abs)) = paths::resolve(root, rel) else {
                continue;
            };
            let Ok(meta) = std::fs::metadata(&abs) else {
                continue;
            };
            if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let (matches, file_truncated) = search_one_file(&mut searcher, &matcher, &abs, cancel);
            if file_truncated {
                truncated = true;
            }
            if matches.is_empty() {
                continue;
            }
            total += matches.len();
            files.push(FileMatches {
                path: rel.clone(),
                matches,
            });
            if total >= MAX_MATCHES {
                truncated = true;
                break;
            }
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::BadRequest("cancelled".into()));
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        return Ok(SearchResult {
            total_matches: files.iter().map(|f| f.matches.len()).sum(),
            files,
            truncated,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }

    let found: Mutex<Vec<FileMatches>> = Mutex::new(Vec::new());
    let total = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);

    let start = match query.dir.as_deref().filter(|d| !d.is_empty()) {
        Some(dir) => paths::resolve_existing(root, dir)?,
        None => root.to_path_buf(),
    };
    let path_filter_ref = &path_filter;
    WalkBuilder::new(&start)
        .hidden(false)
        .follow_links(false)
        // as the path list: a plain folder's .gitignore files still apply
        .require_git(worktree::in_repository(root))
        .max_filesize(Some(MAX_FILE_BYTES))
        .filter_entry(|e| e.file_name() != ".git")
        .build_parallel()
        .run(|| {
            let matcher = matcher.clone();
            let mut searcher = SearcherBuilder::new()
                .binary_detection(BinaryDetection::quit(0))
                .line_number(true)
                .build();
            let (found, total, truncated) = (&found, &total, &truncated);
            Box::new(move |item| {
                if cancel.load(Ordering::Relaxed) || truncated.load(Ordering::Relaxed) {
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
                // Filter paths *before* reading file contents or counting toward MAX_MATCHES
                if let Some(pf) = path_filter_ref
                    && !pf.matches(&rel)
                {
                    return WalkState::Continue;
                }
                let (matches, file_truncated) =
                    search_one_file(&mut searcher, &matcher, entry.path(), cancel);
                if file_truncated {
                    truncated.store(true, Ordering::Relaxed);
                }
                if matches.is_empty() {
                    return WalkState::Continue;
                }
                let n = matches.len();
                if total.fetch_add(n, Ordering::Relaxed) + n >= MAX_MATCHES {
                    truncated.store(true, Ordering::Relaxed);
                }
                found.lock().push(FileMatches { path: rel, matches });
                WalkState::Continue
            })
        });

    if cancel.load(Ordering::Relaxed) {
        return Err(Error::BadRequest("cancelled".into()));
    }
    let mut files = found.into_inner();
    files.sort_by(|a, b| a.path.cmp(&b.path)); // parallel walk order is random
    Ok(SearchResult {
        total_matches: files.iter().map(|f| f.matches.len()).sum(),
        files,
        truncated: truncated.load(Ordering::Relaxed),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn search_one_file(
    searcher: &mut grep_searcher::Searcher,
    matcher: &grep_regex::RegexMatcher,
    path: &Path,
    cancel: &AtomicBool,
) -> (Vec<LineMatch>, bool) {
    let mut matches = Vec::new();
    let mut file_truncated = false;
    let _ = searcher.search_path(
        matcher,
        path,
        UTF8(|line, text| {
            if cancel.load(Ordering::Relaxed) {
                return Ok(false);
            }
            if matches.len() >= MAX_MATCHES_PER_FILE {
                file_truncated = true;
                return Ok(false);
            }
            let text = text.trim_end_matches(['\n', '\r']);
            let mut spans = Vec::new();
            if exceeds_char_limit(text, MAX_LINE_CHARS) {
                // Minified mega-lines can be up to 2 MB: find only the first match and
                // collect spans inside the clipped 300-char display window.
                if let Ok(Some(first)) = matcher.find(text.as_bytes()) {
                    let (start, end) = window_bounds(text, first.start());
                    let _ = matcher.find_iter_at(text.as_bytes(), start, |m| {
                        if m.start() >= end {
                            return false;
                        }
                        spans.push((m.start(), m.end()));
                        true
                    });
                }
            } else {
                let _ = matcher.find_iter(text.as_bytes(), |m| {
                    spans.push((m.start(), m.end()));
                    true
                });
            }
            matches.push(clip_line(line, text, &spans));
            Ok(true)
        }),
    );
    (matches, file_truncated)
}

fn exceeds_char_limit(text: &str, max_chars: usize) -> bool {
    if text.len() <= max_chars {
        return false;
    }
    if text.len() > max_chars * 4 {
        return true;
    }
    text.chars().nth(max_chars).is_some()
}

fn window_bounds(text: &str, first_byte: usize) -> (usize, usize) {
    let start = floor_char(text, first_byte.saturating_sub(MAX_LINE_CHARS / 3));
    let mut end = floor_char(text, (start + MAX_LINE_CHARS * 2).min(text.len()));
    // keep it to MAX_LINE_CHARS characters
    if let Some((i, _)) = text[start..end].char_indices().nth(MAX_LINE_CHARS) {
        end = start + i;
    }
    (start, end)
}

/// Cut very long lines to a window around the first match and convert byte
/// spans to UTF-16 offsets within the returned text.
fn clip_line(line: u64, text: &str, spans: &[(usize, usize)]) -> LineMatch {
    let (start, end) = if exceeds_char_limit(text, MAX_LINE_CHARS) {
        let first = spans.first().map_or(0, |s| s.0);
        window_bounds(text, first)
    } else {
        (0, text.len())
    };
    let window = &text[start..end];
    let utf16 = |byte: usize| -> u32 {
        let b = byte.clamp(start, end) - start;
        window[..floor_char(window, b)].encode_utf16().count() as u32
    };
    let ranges: Vec<[u32; 2]> = spans
        .iter()
        .filter(|(s, e)| *e > start && *s < end)
        .map(|(s, e)| [utf16(*s), utf16(*e)])
        .collect();
    let mut text_out = String::with_capacity(window.len() + 2);
    if start > 0 {
        text_out.push('…');
    }
    text_out.push_str(window);
    // the leading ellipsis shifts offsets by one UTF-16 unit
    let ranges = if start > 0 {
        ranges
            .into_iter()
            .map(|[a, b]: [u32; 2]| [a + 1, b + 1])
            .collect()
    } else {
        ranges
    };
    LineMatch {
        line,
        text: text_out,
        ranges,
    }
}

fn floor_char(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_ranges() {
        let m = clip_line(3, "let 名字 = name;", &[(13, 17)]);
        assert_eq!(m.ranges, vec![[9, 13]]);
        assert_eq!(
            &m.text.encode_utf16().collect::<Vec<_>>()[9..13],
            "name".encode_utf16().collect::<Vec<_>>()
        );
    }

    #[test]
    fn long_line_is_clipped_around_match() {
        let text = format!("{}needle{}", "x".repeat(5000), "y".repeat(5000));
        let m = clip_line(1, &text, &[(5000, 5006)]);
        assert!(m.text.starts_with('…'));
        assert!(m.text.chars().count() <= MAX_LINE_CHARS + 1);
        let [a, b] = m.ranges[0];
        let hit: String = m.text.encode_utf16().collect::<Vec<_>>()[a as usize..b as usize]
            .iter()
            .map(|&u| u as u8 as char)
            .collect();
        assert_eq!(hit, "needle");
    }

    #[test]
    fn path_filter_supports_include_exclude_and_wildcards() {
        let pf = PathFilter::parse(Some("*.{tsx,ts}, .rs !test !generated")).unwrap();
        assert!(pf.matches("web/src/App.tsx"));
        assert!(pf.matches("web/src/util.ts"));
        assert!(pf.matches("crates/alder/src/main.rs"));
        assert!(!pf.matches("web/src/App.test.tsx"));
        assert!(!pf.matches("web/src/generated/Type.tsx"));
        assert!(!pf.matches("web/src/app.css"));

        // Invalid/incomplete glob falls back gracefully without panicking
        let incomplete = PathFilter::parse(Some("[draft")).unwrap();
        assert!(incomplete.matches("docs/[draft].md"));
    }

    #[test]
    fn search_in_paths_respects_changed_list_and_filter() {
        let dir = std::env::temp_dir().join(format!(
            "alder-search-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let root = std::fs::canonicalize(&dir).unwrap();
        std::fs::write(root.join("a.ts"), "const needle = 1;\n").unwrap();
        std::fs::write(root.join("b.ts"), "const needle = 2;\n").unwrap();
        std::fs::write(root.join("c.test.ts"), "const needle = 3;\n").unwrap();

        let q = SearchQuery {
            q: "needle".into(),
            regex: false,
            case_sensitive: false,
            whole_word: false,
            dir: None,
            path_filter: Some("!test".into()),
            changed_only: true,
        };
        let cancel = AtomicBool::new(false);
        let res =
            search_in_paths(&root, &q, &["a.ts".into(), "c.test.ts".into()], &cancel).unwrap();
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(res.files.len(), 1);
        assert_eq!(res.files[0].path, "a.ts");
    }

    #[test]
    fn minified_line_clips_within_display_window() {
        let dir = std::env::temp_dir().join(format!("alder-search-min-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = std::fs::canonicalize(&dir).unwrap();
        // ~200 KB single minified line with thousands of matches
        let minified = "foo=1;".repeat(35_000);
        std::fs::write(root.join("bundle.min.js"), &minified).unwrap();
        let q = SearchQuery {
            q: "foo".into(),
            regex: false,
            case_sensitive: false,
            whole_word: false,
            dir: None,
            path_filter: None,
            changed_only: false,
        };
        let cancel = AtomicBool::new(false);
        let res = search(&root, &q, &cancel).unwrap();
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(res.files.len(), 1);
        let m = &res.files[0].matches[0];
        assert!(m.text.chars().count() <= MAX_LINE_CHARS + 1);
        assert!(!m.ranges.is_empty());
        assert!(m.ranges.len() <= MAX_LINE_CHARS / 3);
        assert_eq!(m.ranges[0], [0, 3]);
    }
}

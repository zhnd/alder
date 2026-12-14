//! Content search across a worktree, built on ripgrep's own libraries
//! (`ignore` parallel walker + `grep-searcher` + `grep-regex`).
//!
//! Honors every .gitignore level, skips binaries and large files, stops at a
//! result cap, and polls a cancel flag so an abandoned search (user typed
//! another character) stops burning CPU.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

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

pub fn search(root: &Path, query: &SearchQuery, cancel: &AtomicBool) -> Result<SearchResult> {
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

    let found: Mutex<Vec<FileMatches>> = Mutex::new(Vec::new());
    let total = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);

    let start = match query.dir.as_deref().filter(|d| !d.is_empty()) {
        Some(dir) => paths::resolve_existing(root, dir)?,
        None => root.to_path_buf(),
    };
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
                let mut matches = Vec::new();
                let _ = searcher.search_path(
                    &matcher,
                    entry.path(),
                    UTF8(|line, text| {
                        if matches.len() >= MAX_MATCHES_PER_FILE || cancel.load(Ordering::Relaxed) {
                            return Ok(false);
                        }
                        let text = text.trim_end_matches(['\n', '\r']);
                        let mut spans = Vec::new();
                        let _ = matcher.find_iter(text.as_bytes(), |m| {
                            spans.push((m.start(), m.end()));
                            true
                        });
                        matches.push(clip_line(line, text, &spans));
                        Ok(true)
                    }),
                );
                if matches.is_empty() {
                    return WalkState::Continue;
                }
                let n = matches.len();
                if total.fetch_add(n, Ordering::Relaxed) + n >= MAX_MATCHES {
                    truncated.store(true, Ordering::Relaxed);
                }
                if let Some(path) = paths::to_rel(root, entry.path()) {
                    found.lock().push(FileMatches { path, matches });
                }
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

/// Cut very long lines to a window around the first match and convert byte
/// spans to UTF-16 offsets within the returned text.
fn clip_line(line: u64, text: &str, spans: &[(usize, usize)]) -> LineMatch {
    let (mut start, mut end) = (0, text.len());
    if text.chars().count() > MAX_LINE_CHARS {
        let first = spans.first().map_or(0, |s| s.0);
        start = floor_char(text, first.saturating_sub(MAX_LINE_CHARS / 3));
        end = floor_char(text, (start + MAX_LINE_CHARS * 2).min(text.len()));
        // keep it to MAX_LINE_CHARS characters
        if let Some((i, _)) = text[start..end].char_indices().nth(MAX_LINE_CHARS) {
            end = start + i;
        }
    }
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
}

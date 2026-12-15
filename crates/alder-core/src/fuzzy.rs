//! Fuzzy file matcher for Quick Open (`⌘P`).
//!
//! Runs directly against `alder-core`'s cached `PathList` so Quick Open never
//! needs to transfer hundreds of thousands of paths into the webview.
//! Subsequence match with VS Code-like preferences: basename hits, consecutive
//! runs, word starts, camelCase humps, and shorter paths on ties.

use std::cmp::Ordering;

use serde::Serialize;

/// Maximum results returned for a single Quick Open query.
const MAX_LIMIT: usize = 200;

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyPathHit {
    pub path: String,
    pub score: f64,
    /// Matched indices as UTF-16 code-unit offsets (matching JS `path[i]`).
    pub positions: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyPathResult {
    pub hits: Vec<FuzzyPathHit>,
    /// Total number of files (excluding empty-directory entries) in the worktree.
    pub total: usize,
}

/// Filter `paths` against `query`, returning at most `limit` top-ranked hits
/// plus the total file count.
pub fn filter_paths(paths: &[String], query: &str, limit: usize) -> FuzzyPathResult {
    let limit = limit.min(MAX_LIMIT);
    let q_chars: Vec<char> = query
        .chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect();

    if q_chars.is_empty() || limit == 0 {
        let total = paths.iter().filter(|p| !p.ends_with('/')).count();
        return FuzzyPathResult {
            hits: Vec::new(),
            total,
        };
    }

    let q_ascii: Option<Vec<u8>> = q_chars
        .iter()
        .all(|c| c.is_ascii())
        .then(|| q_chars.iter().map(|&c| c as u8).collect());

    let mut total = 0usize;
    let mut hits = Vec::new();
    let mut scratch: Vec<u32> = Vec::with_capacity(q_chars.len());

    for path in paths {
        if path.ends_with('/') {
            continue;
        }
        total += 1;

        let matched = match (&q_ascii, path.is_ascii()) {
            (Some(qa), true) => score_ascii(path.as_bytes(), qa, &mut scratch),
            _ => score_unicode(path, &q_chars, &mut scratch),
        };
        if let Some(score) = matched {
            hits.push(FuzzyPathHit {
                path: path.clone(),
                score,
                positions: scratch.clone(),
            });
        }
    }

    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.path.len().cmp(&b.path.len()))
    });
    hits.truncate(limit);

    FuzzyPathResult { hits, total }
}

#[inline]
fn is_sep_byte(b: u8) -> bool {
    matches!(b, b'/' | b'_' | b'-' | b'.' | b' ')
}

#[inline]
fn is_sep_char(c: char) -> bool {
    matches!(c, '/' | '_' | '-' | '.' | ' ')
}

/// Zero-allocation ASCII fast path: scans raw bytes directly.
fn score_ascii(bytes: &[u8], q: &[u8], out: &mut Vec<u32>) -> Option<f64> {
    let base_start = bytes
        .iter()
        .rposition(|&b| b == b'/')
        .map_or(0, |idx| idx + 1);

    let in_base = match_ascii(bytes, q, base_start, out);
    if !in_base && !match_ascii(bytes, q, 0, out) {
        return None;
    }

    let mut s = 0.0;
    for (i, &pos) in out.iter().enumerate() {
        let p = pos as usize;
        s += 1.0;
        if i > 0 && out[i - 1] + 1 == pos {
            s += 5.0; // consecutive
        }
        if p == 0 || is_sep_byte(bytes[p - 1]) {
            s += 4.0; // word start
        }
        if p > 0 && bytes[p].is_ascii_uppercase() && bytes[p - 1].is_ascii_lowercase() {
            s += 2.0; // camelCase hump
        }
        if p >= base_start {
            s += 3.0; // in basename
        }
    }
    if in_base {
        s += 10.0;
    }
    if bytes.len() - base_start >= q.len()
        && bytes[base_start..base_start + q.len()]
            .iter()
            .zip(q.iter())
            .all(|(&a, &b)| a.to_ascii_lowercase() == b)
    {
        s += 15.0;
    }
    s -= (bytes.len() as f64) * 0.05;
    Some(s)
}

fn match_ascii(bytes: &[u8], q: &[u8], from: usize, out: &mut Vec<u32>) -> bool {
    out.clear();
    let mut j = 0;
    for (i, &b) in bytes.iter().enumerate().skip(from) {
        if j == q.len() {
            break;
        }
        if b.to_ascii_lowercase() == q[j] {
            out.push(i as u32);
            j += 1;
        }
    }
    j == q.len()
}

/// Unicode fallback preserving exact UTF-16 code-unit positions for JS rendering.
fn score_unicode(path: &str, q: &[char], out: &mut Vec<u32>) -> Option<f64> {
    // Store (original char, lowercased char, utf16 offset).
    let mut chars: Vec<(char, char, u32)> = Vec::with_capacity(path.len());
    let mut utf16 = 0u32;
    let mut base_start_idx = 0usize;
    for ch in path.chars() {
        let lower = ch.to_lowercase().next().unwrap_or(ch);
        if ch == '/' {
            base_start_idx = chars.len() + 1;
        }
        chars.push((ch, lower, utf16));
        utf16 += ch.len_utf16() as u32;
    }

    let mut matched_idx = Vec::with_capacity(q.len());
    let in_base = match_unicode(&chars, q, base_start_idx, &mut matched_idx);
    if !in_base && !match_unicode(&chars, q, 0, &mut matched_idx) {
        return None;
    }

    out.clear();
    let mut s = 0.0;
    for (i, &idx) in matched_idx.iter().enumerate() {
        let (orig, lower, pos) = chars[idx];
        out.push(pos);
        s += 1.0;
        if i > 0 && matched_idx[i - 1] + 1 == idx {
            s += 5.0;
        }
        if idx == 0 || is_sep_char(chars[idx - 1].1) {
            s += 4.0;
        }
        if idx > 0 && orig != lower && chars[idx - 1].0 == chars[idx - 1].1 {
            s += 2.0;
        }
        if idx >= base_start_idx {
            s += 3.0;
        }
    }
    if in_base {
        s += 10.0;
    }
    if chars.len() - base_start_idx >= q.len()
        && chars[base_start_idx..base_start_idx + q.len()]
            .iter()
            .zip(q.iter())
            .all(|(&(_, lower, _), &qc)| lower == qc)
    {
        s += 15.0;
    }
    s -= (utf16 as f64) * 0.05;
    Some(s)
}

fn match_unicode(
    chars: &[(char, char, u32)],
    q: &[char],
    from: usize,
    out_idx: &mut Vec<usize>,
) -> bool {
    out_idx.clear();
    let mut j = 0;
    for (i, &(_, lower, _)) in chars.iter().enumerate().skip(from) {
        if j == q.len() {
            break;
        }
        if lower == q[j] {
            out_idx.push(i);
            j += 1;
        }
    }
    j == q.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(list: &[&str]) -> Vec<String> {
        list.iter().map(|v| (*v).to_owned()).collect()
    }

    #[test]
    fn skips_empty_queries_and_directories_and_ranks_basename_first() {
        let paths = s(&[
            "empty/",
            "src/components/button.tsx",
            "src/button/index.ts",
            "btn/other.ts",
            "src/ui/MyButton.tsx",
        ]);

        let empty = filter_paths(&paths, "   ", 50);
        assert!(empty.hits.is_empty());
        assert_eq!(empty.total, 4);

        let res = filter_paths(&paths, "btn", 50);
        assert_eq!(res.total, 4);
        assert_eq!(res.hits[0].path, "src/components/button.tsx");
        assert!(!res.hits.iter().any(|h| h.path.ends_with('/')));
    }

    #[test]
    fn tracks_exact_utf16_positions_for_unicode_paths() {
        let paths = s(&["文档/架构设计.md", "src/app.ts"]);
        let res = filter_paths(&paths, "架设", 10);
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.hits[0].path, "文档/架构设计.md");
        // "文档/" = 3 UTF-16 units -> '架' at 3, '设' at 5
        assert_eq!(res.hits[0].positions, vec![3, 5]);
    }
}

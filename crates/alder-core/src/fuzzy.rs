//! Optimal fuzzy file & folder matcher for Quick Open (`⌘P`).
//!
//! Runs directly against `alder-core`'s cached `PathList` (and its lazy `DirSpan`
//! index) so Quick Open never needs to transfer hundreds of thousands of paths
//! into the webview.
//!
//! Highlights (modeled on VS Code & WebStorm):
//! - Optimal dynamic-programming alignment (avoids greedy left-to-right traps
//!   like matching `f` in `code-surface` instead of `find-bar`).
//! - First-class folder matching: matched folders automatically include their
//!   direct files & subfolders so typing a folder name surfaces its contents.
//! - Trailing `/` enters explicit folder browse mode (`find-bar/` or `/`).
//! - Leading `/` anchors matching to the worktree root.
//! - Slash-aware `dir/file` matching and space-separated multi-token queries.

use std::cmp::Ordering;

use serde::Serialize;

use crate::pathlist::{DirSpan, PathList};

/// Maximum file results returned for a single Quick Open query.
const MAX_LIMIT: usize = 200;
/// Maximum matched folders returned in normal query mode.
const MAX_FOLDER_HITS: usize = 8;
/// How many top matched folders get their direct children populated inline.
const AUTO_EXPAND_FOLDERS: usize = 3;
/// Max inline preview children per auto-expanded folder.
const INLINE_CHILD_LIMIT: usize = 8;
/// Maximum folders returned in explicit `dir/` browse mode.
const MAX_BROWSE_FOLDERS: usize = 5;

/// DP guard limits so worst-case memory and latency stay tiny even on pathological paths.
const MAX_DP_HAYSTACK: usize = 512;
const MAX_DP_NEEDLE: usize = 64;

const NEG_INF: i32 = i32::MIN / 4;
const SCORE_MATCH_BASE: i32 = 4;
const SCORE_CONSECUTIVE: i32 = 32;
const SCORE_SEG_START: i32 = 28;
const SCORE_WORD_START: i32 = 20;
const SCORE_CAMEL: i32 = 16;
const SCORE_IN_BASE: i32 = 18;
const PENALTY_GAP_START: i32 = -3;
const PENALTY_GAP_EXTEND: i32 = -1;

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
pub struct FolderChild {
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyFolderHit {
    /// Relative directory path without trailing slash (`""` for worktree root in `/` browse).
    pub path: String,
    pub score: f64,
    /// Matched indices in `path` as UTF-16 code-unit offsets.
    pub positions: Vec<u32>,
    /// Total number of non-directory files anywhere inside this folder.
    pub file_count: usize,
    /// Total number of direct children (files + immediate subfolders) inside this folder.
    pub direct_count: usize,
    /// Direct children surfaced automatically under this folder.
    pub children: Vec<FolderChild>,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FuzzyPathResult {
    pub hits: Vec<FuzzyPathHit>,
    pub folders: Vec<FuzzyFolderHit>,
    /// True when the query ended with `/` (explicit folder browse mode).
    pub folder_browse: bool,
    /// Total number of files (excluding empty-directory entries) in the worktree.
    pub total: usize,
}

/// Filter a cached [`PathList`] against `query`, returning top file matches and
/// matched folders (with automatic direct children).
pub fn filter_path_list(list: &PathList, query: &str, limit: usize) -> FuzzyPathResult {
    let limit = limit.min(MAX_LIMIT);
    let total = list.file_count();
    let normalized = query.trim().replace('\\', "/");
    let stripped = if normalized == "./" {
        "/"
    } else {
        normalized.strip_prefix("./").unwrap_or(&normalized)
    };
    let trimmed = stripped.trim();

    if trimmed.is_empty() || limit == 0 {
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: Vec::new(),
            folder_browse: false,
            total,
        };
    }

    let root_anchored = trimmed.starts_with('/');
    let folder_browse = trimmed.ends_with('/');
    let body = trimmed.trim_start_matches('/').trim_end_matches('/').trim();

    if folder_browse && body.is_empty() {
        // Query was `/` (or `///`): browse worktree root directly.
        let (children, direct_count) = list.direct_children("", 0, list.paths.len(), false, limit);
        let root_hit = FuzzyFolderHit {
            path: String::new(),
            score: 1000.0,
            positions: Vec::new(),
            file_count: total,
            direct_count,
            children: children
                .into_iter()
                .map(|(path, is_dir)| FolderChild { path, is_dir })
                .collect(),
        };
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: vec![root_hit],
            folder_browse: true,
            total,
        };
    }

    let parsed = parse_tokens(body, root_anchored);
    if parsed.is_empty() {
        return FuzzyPathResult {
            hits: Vec::new(),
            folders: Vec::new(),
            folder_browse,
            total,
        };
    }

    let mut scratch = Scratch::default();
    let dirs = list.dirs();

    // Score matching directories without cloning positions until Top-K winners are chosen.
    let mut dir_matches: Vec<(usize, f64)> = Vec::new();
    for (idx, dir) in dirs.iter().enumerate() {
        if let Some(score) = score_target(&dir.path, &parsed, &mut scratch) {
            dir_matches.push((idx, score));
        }
    }
    let cmp_dir = |a: &(usize, f64), b: &(usize, f64)| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(Ordering::Equal)
            .then_with(|| dirs[a.0].path.len().cmp(&dirs[b.0].path.len()))
            .then_with(|| dirs[a.0].path.cmp(&dirs[b.0].path))
    };
    let dir_cap = if folder_browse {
        MAX_BROWSE_FOLDERS
    } else {
        MAX_FOLDER_HITS
    };
    if dir_matches.len() > dir_cap {
        dir_matches.select_nth_unstable_by(dir_cap, cmp_dir);
        dir_matches.truncate(dir_cap);
    }
    dir_matches.sort_by(cmp_dir);

    if folder_browse {
        let folders = dir_matches
            .into_iter()
            .enumerate()
            .map(|(rank, (idx, score))| {
                let d: &DirSpan = &dirs[idx];
                let _ = score_target(&d.path, &parsed, &mut scratch);
                let positions = scratch.positions.clone();
                let child_cap = if rank == 0 { limit } else { INLINE_CHILD_LIMIT };
                let (children, direct_count) =
                    list.direct_children(&d.path, d.start, d.end, false, child_cap);
                FuzzyFolderHit {
                    path: d.path.clone(),
                    score,
                    positions,
                    file_count: d.file_count,
                    direct_count,
                    children: children
                        .into_iter()
                        .map(|(path, is_dir)| FolderChild { path, is_dir })
                        .collect(),
                }
            })
            .collect();
        return FuzzyPathResult {
            hits: Vec::new(),
            folders,
            folder_browse: true,
            total,
        };
    }

    let folders: Vec<FuzzyFolderHit> = dir_matches
        .into_iter()
        .enumerate()
        .map(|(rank, (idx, score))| {
            let d: &DirSpan = &dirs[idx];
            let _ = score_target(&d.path, &parsed, &mut scratch);
            let positions = scratch.positions.clone();
            let child_cap = if rank < AUTO_EXPAND_FOLDERS {
                INLINE_CHILD_LIMIT
            } else {
                0
            };
            let (children, direct_count) =
                list.direct_children(&d.path, d.start, d.end, true, child_cap);
            FuzzyFolderHit {
                path: d.path.clone(),
                score,
                positions,
                file_count: d.file_count,
                direct_count,
                children: children
                    .into_iter()
                    .map(|(path, is_dir)| FolderChild { path, is_dir })
                    .collect(),
            }
        })
        .collect();

    // Score matching files with lightweight (index, score) pairs (zero String / Vec clones across
    // up to 300k entries), select Top-K in O(N), then extract positions only for the winners.
    let mut file_matches: Vec<(usize, f64)> = Vec::new();
    for (idx, path) in list.paths.iter().enumerate() {
        if path.ends_with('/') {
            continue;
        }
        if let Some(score) = score_target(path, &parsed, &mut scratch) {
            file_matches.push((idx, score));
        }
    }

    let cmp_file = |a: &(usize, f64), b: &(usize, f64)| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(Ordering::Equal)
            .then_with(|| list.paths[a.0].len().cmp(&list.paths[b.0].len()))
            .then_with(|| list.paths[a.0].cmp(&list.paths[b.0]))
    };
    if file_matches.len() > limit {
        file_matches.select_nth_unstable_by(limit, cmp_file);
        file_matches.truncate(limit);
    }
    file_matches.sort_by(cmp_file);

    let hits: Vec<FuzzyPathHit> = file_matches
        .into_iter()
        .map(|(idx, score)| {
            let path = &list.paths[idx];
            let _ = score_target(path, &parsed, &mut scratch);
            FuzzyPathHit {
                path: path.clone(),
                score,
                positions: scratch.positions.clone(),
            }
        })
        .collect();

    FuzzyPathResult {
        hits,
        folders,
        folder_browse: false,
        total,
    }
}

/// Convenience helper for slices (used in unit tests).
pub fn filter_paths(paths: &[String], query: &str, limit: usize) -> FuzzyPathResult {
    let list = PathList::new(paths.to_vec(), false);
    filter_path_list(&list, query, limit)
}

// ---- Query tokenization ---------------------------------------------------

struct ParsedToken {
    chars: Vec<char>,
    ascii: Option<Vec<u8>>,
    /// If the token contains `/`, split into `(dir_part, file_part)` at the last `/`.
    split: Option<(Box<ParsedToken>, Box<ParsedToken>)>,
    root_anchored: bool,
}

fn make_token(raw: &str, root_anchored: bool, allow_split: bool) -> Option<ParsedToken> {
    let chars: Vec<char> = raw.chars().flat_map(char::to_lowercase).collect();
    if chars.is_empty() {
        return None;
    }
    let ascii = chars
        .iter()
        .all(|c| c.is_ascii())
        .then(|| chars.iter().map(|&c| c as u8).collect());
    let split = if allow_split {
        raw.rsplit_once('/').and_then(|(dir_part, file_part)| {
            let dp = dir_part.trim_matches('/');
            let fp = file_part.trim_matches('/');
            if dp.is_empty() || fp.is_empty() {
                return None;
            }
            let d_tok = make_token(dp, root_anchored, false)?;
            let f_tok = make_token(fp, false, false)?;
            Some((Box::new(d_tok), Box::new(f_tok)))
        })
    } else {
        None
    };
    Some(ParsedToken {
        chars,
        ascii,
        split,
        root_anchored,
    })
}

fn parse_tokens(body: &str, root_anchored: bool) -> Vec<ParsedToken> {
    let mut out = Vec::new();
    for (idx, part) in body.split_whitespace().enumerate() {
        let anchored = root_anchored && idx == 0;
        if let Some(tok) = make_token(part, anchored, true) {
            out.push(tok);
        }
    }
    out
}

// ---- Reusable scratch buffers (zero per-path allocations) -----------------

#[derive(Default)]
struct Scratch {
    positions: Vec<u32>,
    token_pos: Vec<u32>,
    split_pos_a: Vec<u32>,
    split_pos_b: Vec<u32>,
    /// Flat DP score tables (`(m * n)`): `match_tbl` = matched at `(j, i)`, `best_tbl` = best up to `(j, i)`.
    match_tbl: Vec<i32>,
    best_tbl: Vec<i32>,
    char_bonus: Vec<i32>,
    unicode_chars: Vec<(char, char, u32)>,
}

fn score_target(path: &str, tokens: &[ParsedToken], scratch: &mut Scratch) -> Option<f64> {
    scratch.positions.clear();
    let is_ascii = path.is_ascii();
    let mut total_score = 0.0;

    if tokens.len() == 1 {
        let s = score_single_token(path, is_ascii, &tokens[0], scratch, true)?;
        total_score = s;
    } else {
        let mut prev_start: Option<u32> = None;
        for tok in tokens {
            let s = score_single_token(path, is_ascii, tok, scratch, false)?;
            total_score += s;
            if let (Some(prev), Some(&first)) = (prev_start, scratch.token_pos.first())
                && first > prev
            {
                // Small bonus when multi-word tokens appear in typed order.
                total_score += 8.0;
            }
            prev_start = scratch.token_pos.first().copied();
            scratch.positions.extend_from_slice(&scratch.token_pos);
        }
        scratch.positions.sort_unstable();
        scratch.positions.dedup();
    }

    // Prefer shorter paths on ties.
    let len = if is_ascii {
        path.len() as f64
    } else {
        path.encode_utf16().count() as f64
    };
    total_score -= len * 0.15;
    Some(total_score)
}

fn score_single_token(
    path: &str,
    is_ascii: bool,
    tok: &ParsedToken,
    scratch: &mut Scratch,
    write_direct: bool,
) -> Option<f64> {
    // If token contains `dir/file`, try matching `dir` against the parent directory
    // and `file` against the basename, and take the better score vs full-path matching.
    let mut split_best: Option<f64> = None;
    if let Some((ref dir_tok, ref file_tok)) = tok.split
        && let Some(slash_byte) = path.rfind('/')
    {
        let dir_str = &path[..slash_byte];
        let file_str = &path[slash_byte + 1..];
        let dir_offset_utf16 = if is_ascii {
            (slash_byte + 1) as u32
        } else {
            path[..slash_byte + 1].encode_utf16().count() as u32
        };

        if let Some(ds) = score_atom(dir_str, dir_str.is_ascii(), dir_tok, scratch) {
            scratch.split_pos_a.clear();
            scratch.split_pos_a.extend_from_slice(&scratch.token_pos);
            if let Some(fs) = score_atom(file_str, file_str.is_ascii(), file_tok, scratch) {
                scratch.split_pos_b.clear();
                for &p in &scratch.token_pos {
                    scratch.split_pos_b.push(p + dir_offset_utf16);
                }
                split_best = Some(ds + fs + 40.0);
            }
        }
    }

    let full_best = score_atom(path, is_ascii, tok, scratch);

    match (split_best, full_best) {
        (Some(sb), Some(fb)) if sb >= fb => {
            if write_direct {
                scratch.positions.clear();
                scratch.positions.extend_from_slice(&scratch.split_pos_a);
                scratch.positions.extend_from_slice(&scratch.split_pos_b);
            } else {
                scratch.token_pos.clear();
                scratch.token_pos.extend_from_slice(&scratch.split_pos_a);
                scratch.token_pos.extend_from_slice(&scratch.split_pos_b);
            }
            Some(sb)
        }
        (Some(sb), None) => {
            if write_direct {
                scratch.positions.clear();
                scratch.positions.extend_from_slice(&scratch.split_pos_a);
                scratch.positions.extend_from_slice(&scratch.split_pos_b);
            } else {
                scratch.token_pos.clear();
                scratch.token_pos.extend_from_slice(&scratch.split_pos_a);
                scratch.token_pos.extend_from_slice(&scratch.split_pos_b);
            }
            Some(sb)
        }
        (_, Some(fb)) => {
            if write_direct {
                scratch.positions.clear();
                scratch.positions.extend_from_slice(&scratch.token_pos);
            }
            Some(fb)
        }
        (None, None) => None,
    }
}

fn score_atom(path: &str, is_ascii: bool, tok: &ParsedToken, scratch: &mut Scratch) -> Option<f64> {
    match (&tok.ascii, is_ascii) {
        (Some(qa), true) => score_ascii_dp(path.as_bytes(), qa, tok.root_anchored, scratch),
        _ => score_unicode_dp(path, &tok.chars, tok.root_anchored, scratch),
    }
}

#[inline]
fn is_word_sep_byte(b: u8) -> bool {
    matches!(b, b'_' | b'-' | b'.' | b' ')
}

#[inline]
fn is_word_sep_char(c: char) -> bool {
    matches!(c, '_' | '-' | '.' | ' ')
}

/// Fast O(N) ASCII subsequence check to reject non-matches before touching DP tables.
#[inline]
fn has_subseq_ascii(bytes: &[u8], q: &[u8], root_anchored: bool) -> bool {
    if q.is_empty() || bytes.len() < q.len() {
        return false;
    }
    if root_anchored && bytes[0].to_ascii_lowercase() != q[0] {
        return false;
    }
    let mut j = usize::from(root_anchored);
    let start = usize::from(root_anchored);
    for &b in &bytes[start..] {
        if j == q.len() {
            return true;
        }
        if b.to_ascii_lowercase() == q[j] {
            j += 1;
        }
    }
    j == q.len()
}

fn score_ascii_dp(
    bytes: &[u8],
    q: &[u8],
    root_anchored: bool,
    scratch: &mut Scratch,
) -> Option<f64> {
    if !has_subseq_ascii(bytes, q, root_anchored) {
        return None;
    }
    let n = bytes.len();
    let m = q.len();
    let base_start = bytes
        .iter()
        .rposition(|&b| b == b'/')
        .map_or(0, |idx| idx + 1);

    let dp_score = if n <= MAX_DP_HAYSTACK && m <= MAX_DP_NEEDLE {
        scratch.char_bonus.clear();
        scratch.char_bonus.reserve(n);
        for i in 0..n {
            let mut b = SCORE_MATCH_BASE;
            if i == 0 || bytes[i - 1] == b'/' {
                b += SCORE_SEG_START;
            } else if is_word_sep_byte(bytes[i - 1]) {
                b += SCORE_WORD_START;
            } else if bytes[i].is_ascii_uppercase() && bytes[i - 1].is_ascii_lowercase() {
                b += SCORE_CAMEL;
            }
            if i >= base_start {
                b += SCORE_IN_BASE;
            }
            scratch.char_bonus.push(b);
        }

        let total_cells = m * n;
        scratch.match_tbl.clear();
        scratch.match_tbl.resize(total_cells, NEG_INF);
        scratch.best_tbl.clear();
        scratch.best_tbl.resize(total_cells, NEG_INF);

        // Row 0
        let mut best_so_far = NEG_INF;
        let row0_limit = if root_anchored { 1 } else { n };
        for i in 0..n {
            if best_so_far > NEG_INF {
                best_so_far += PENALTY_GAP_EXTEND;
            }
            if i < row0_limit && bytes[i].to_ascii_lowercase() == q[0] {
                let s = scratch.char_bonus[i];
                scratch.match_tbl[i] = s;
                if s > best_so_far {
                    best_so_far = s;
                }
            }
            scratch.best_tbl[i] = best_so_far;
        }

        // Rows 1..m
        for (j, &qj) in q.iter().enumerate().skip(1) {
            let row = j * n;
            let prev_row = (j - 1) * n;
            let mut best_row = NEG_INF;
            for i in j..n {
                if best_row > NEG_INF {
                    best_row += PENALTY_GAP_EXTEND;
                }
                if bytes[i].to_ascii_lowercase() == qj {
                    let prev_consec = scratch.match_tbl[prev_row + i - 1];
                    let prev_best = scratch.best_tbl[prev_row + i - 1];
                    let consec_score = if prev_consec > NEG_INF {
                        prev_consec + SCORE_CONSECUTIVE + scratch.char_bonus[i]
                    } else {
                        NEG_INF
                    };
                    let gap_score = if prev_best > NEG_INF {
                        prev_best + PENALTY_GAP_START + scratch.char_bonus[i]
                    } else {
                        NEG_INF
                    };
                    let s = consec_score.max(gap_score);
                    scratch.match_tbl[row + i] = s;
                    if s > best_row {
                        best_row = s;
                    }
                }
                scratch.best_tbl[row + i] = best_row;
            }
        }

        // Find best ending column in last row.
        let last_row = (m - 1) * n;
        let mut best_end = 0usize;
        let mut best_val = NEG_INF;
        for i in (m - 1)..n {
            let v = scratch.match_tbl[last_row + i];
            if v > best_val {
                best_val = v;
                best_end = i;
            }
        }
        if best_val <= NEG_INF {
            return None;
        }

        // Backtrack optimal positions.
        scratch.token_pos.clear();
        scratch.token_pos.resize(m, 0);
        let mut col = best_end;
        scratch.token_pos[m - 1] = col as u32;
        for j in (1..m).rev() {
            let cur_score = scratch.match_tbl[j * n + col];
            let bonus = scratch.char_bonus[col];
            let prev_row = (j - 1) * n;
            // Check if consecutive transition produced cur_score.
            if scratch.match_tbl[prev_row + col - 1] > NEG_INF
                && scratch.match_tbl[prev_row + col - 1] + SCORE_CONSECUTIVE + bonus == cur_score
            {
                col -= 1;
            } else {
                // Find the highest-scoring column < col in prev_row (closest on ties).
                let mut best_p = j - 1;
                let mut best_ps = NEG_INF;
                for p in (j - 1)..col {
                    let s =
                        scratch.match_tbl[prev_row + p] + (col - 1 - p) as i32 * PENALTY_GAP_EXTEND;
                    if s >= best_ps {
                        best_ps = s;
                        best_p = p;
                    }
                }
                col = best_p;
            }
            scratch.token_pos[j - 1] = col as u32;
        }

        f64::from(best_val)
    } else {
        // Long-path greedy fallback.
        scratch.token_pos.clear();
        let start = if !root_anchored && has_subseq_ascii(&bytes[base_start..], q, false) {
            base_start
        } else {
            0
        };
        let mut j = 0;
        for (i, &b) in bytes.iter().enumerate().skip(start) {
            if j == m {
                break;
            }
            if b.to_ascii_lowercase() == q[j] {
                scratch.token_pos.push(i as u32);
                j += 1;
            }
        }
        if j != m {
            return None;
        }
        (m as f64) * 10.0
    };

    Some(dp_score + extra_ascii_bonuses(bytes, base_start, q, &scratch.token_pos))
}

fn extra_ascii_bonuses(bytes: &[u8], base_start: usize, q: &[u8], pos: &[u32]) -> f64 {
    let mut bonus = 0.0;
    let base = &bytes[base_start..];
    let first = pos[0] as usize;
    let last = *pos.last().unwrap() as usize;

    // All matched chars inside basename.
    if first >= base_start {
        bonus += 65.0;
    }

    // Basename prefix / exact stem / exact basename bonuses.
    if base.len() >= q.len()
        && base[..q.len()]
            .iter()
            .zip(q.iter())
            .all(|(&a, &b)| a.to_ascii_lowercase() == b)
    {
        bonus += 35.0;
        if base.len() == q.len() {
            bonus += 70.0; // exact filename or folder name
        } else if base[q.len()] == b'.' {
            bonus += 55.0; // exact file stem (e.g. `fuzzy` -> `fuzzy.rs`)
        }
    }

    // Contiguous exact segment match anywhere in path (e.g. `.../find-bar/...`).
    if last - first + 1 == q.len() {
        let starts_seg = first == 0 || bytes[first - 1] == b'/';
        let ends_seg = last + 1 == bytes.len() || bytes[last + 1] == b'/';
        if starts_seg && ends_seg {
            bonus += if first >= base_start { 45.0 } else { 20.0 };
        } else if starts_seg {
            bonus += if first >= base_start { 18.0 } else { 8.0 };
        }
    }

    bonus
}

/// Unicode fallback preserving exact UTF-16 code-unit positions for JS rendering.
fn score_unicode_dp(
    path: &str,
    q: &[char],
    root_anchored: bool,
    scratch: &mut Scratch,
) -> Option<f64> {
    scratch.unicode_chars.clear();
    let mut utf16 = 0u32;
    let mut base_start_idx = 0usize;
    for ch in path.chars() {
        let lower = ch.to_lowercase().next().unwrap_or(ch);
        if ch == '/' {
            base_start_idx = scratch.unicode_chars.len() + 1;
        }
        scratch.unicode_chars.push((ch, lower, utf16));
        utf16 += ch.len_utf16() as u32;
    }

    let chars = &scratch.unicode_chars;
    let n = chars.len();
    let m = q.len();
    if m == 0 || n < m {
        return None;
    }
    if root_anchored && chars[0].1 != q[0] {
        return None;
    }
    // Fast subsequence pre-check.
    {
        let mut j = usize::from(root_anchored);
        for &(_, lower, _) in &chars[usize::from(root_anchored)..] {
            if j == m {
                break;
            }
            if lower == q[j] {
                j += 1;
            }
        }
        if j != m {
            return None;
        }
    }

    let mut matched_idx = Vec::with_capacity(m);
    let dp_score = if n <= MAX_DP_HAYSTACK && m <= MAX_DP_NEEDLE {
        scratch.char_bonus.clear();
        scratch.char_bonus.reserve(n);
        for i in 0..n {
            let mut b = SCORE_MATCH_BASE;
            if i == 0 || chars[i - 1].1 == '/' {
                b += SCORE_SEG_START;
            } else if is_word_sep_char(chars[i - 1].1) {
                b += SCORE_WORD_START;
            } else if chars[i].0 != chars[i].1 && chars[i - 1].0 == chars[i - 1].1 {
                b += SCORE_CAMEL;
            }
            if i >= base_start_idx {
                b += SCORE_IN_BASE;
            }
            scratch.char_bonus.push(b);
        }

        let total_cells = m * n;
        scratch.match_tbl.clear();
        scratch.match_tbl.resize(total_cells, NEG_INF);
        scratch.best_tbl.clear();
        scratch.best_tbl.resize(total_cells, NEG_INF);

        let mut best_so_far = NEG_INF;
        let row0_limit = if root_anchored { 1 } else { n };
        for i in 0..n {
            if best_so_far > NEG_INF {
                best_so_far += PENALTY_GAP_EXTEND;
            }
            if i < row0_limit && chars[i].1 == q[0] {
                let s = scratch.char_bonus[i];
                scratch.match_tbl[i] = s;
                if s > best_so_far {
                    best_so_far = s;
                }
            }
            scratch.best_tbl[i] = best_so_far;
        }

        for (j, &qj) in q.iter().enumerate().skip(1) {
            let row = j * n;
            let prev_row = (j - 1) * n;
            let mut best_row = NEG_INF;
            for i in j..n {
                if best_row > NEG_INF {
                    best_row += PENALTY_GAP_EXTEND;
                }
                if chars[i].1 == qj {
                    let prev_consec = scratch.match_tbl[prev_row + i - 1];
                    let prev_best = scratch.best_tbl[prev_row + i - 1];
                    let consec_score = if prev_consec > NEG_INF {
                        prev_consec + SCORE_CONSECUTIVE + scratch.char_bonus[i]
                    } else {
                        NEG_INF
                    };
                    let gap_score = if prev_best > NEG_INF {
                        prev_best + PENALTY_GAP_START + scratch.char_bonus[i]
                    } else {
                        NEG_INF
                    };
                    let s = consec_score.max(gap_score);
                    scratch.match_tbl[row + i] = s;
                    if s > best_row {
                        best_row = s;
                    }
                }
                scratch.best_tbl[row + i] = best_row;
            }
        }

        let last_row = (m - 1) * n;
        let mut best_end = 0usize;
        let mut best_val = NEG_INF;
        for i in (m - 1)..n {
            let v = scratch.match_tbl[last_row + i];
            if v > best_val {
                best_val = v;
                best_end = i;
            }
        }
        if best_val <= NEG_INF {
            return None;
        }

        matched_idx.resize(m, 0);
        let mut col = best_end;
        matched_idx[m - 1] = col;
        for j in (1..m).rev() {
            let cur_score = scratch.match_tbl[j * n + col];
            let bonus = scratch.char_bonus[col];
            let prev_row = (j - 1) * n;
            if scratch.match_tbl[prev_row + col - 1] > NEG_INF
                && scratch.match_tbl[prev_row + col - 1] + SCORE_CONSECUTIVE + bonus == cur_score
            {
                col -= 1;
            } else {
                let mut best_p = j - 1;
                let mut best_ps = NEG_INF;
                for p in (j - 1)..col {
                    let s =
                        scratch.match_tbl[prev_row + p] + (col - 1 - p) as i32 * PENALTY_GAP_EXTEND;
                    if s >= best_ps {
                        best_ps = s;
                        best_p = p;
                    }
                }
                col = best_p;
            }
            matched_idx[j - 1] = col;
        }
        f64::from(best_val)
    } else {
        let mut j = 0;
        for (i, &(_, lower, _)) in chars.iter().enumerate() {
            if j == m {
                break;
            }
            if lower == q[j] {
                matched_idx.push(i);
                j += 1;
            }
        }
        if j != m {
            return None;
        }
        (m as f64) * 10.0
    };

    scratch.token_pos.clear();
    for &idx in &matched_idx {
        scratch.token_pos.push(chars[idx].2);
    }

    let mut bonus = 0.0;
    let first = matched_idx[0];
    let last = *matched_idx.last().unwrap();
    if first >= base_start_idx {
        bonus += 65.0;
    }
    let base = &chars[base_start_idx..];
    if base.len() >= m
        && base[..m]
            .iter()
            .zip(q.iter())
            .all(|(&(_, lower, _), &qc)| lower == qc)
    {
        bonus += 35.0;
        if base.len() == m {
            bonus += 70.0;
        } else if base[m].1 == '.' {
            bonus += 55.0;
        }
    }
    if last - first + 1 == m {
        let starts_seg = first == 0 || chars[first - 1].1 == '/';
        let ends_seg = last + 1 == n || chars[last + 1].1 == '/';
        if starts_seg && ends_seg {
            bonus += if first >= base_start_idx { 45.0 } else { 20.0 };
        } else if starts_seg {
            bonus += if first >= base_start_idx { 18.0 } else { 8.0 };
        }
    }

    Some(dp_score + bonus)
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
            "btn/other.ts",
            "empty/",
            "src/button/index.ts",
            "src/components/button.tsx",
            "src/ui/MyButton.tsx",
        ]);

        let empty = filter_paths(&paths, "   ", 50);
        assert!(empty.hits.is_empty());
        assert!(empty.folders.is_empty());
        assert_eq!(empty.total, 4);

        let res = filter_paths(&paths, "btn", 50);
        assert_eq!(res.total, 4);
        assert_eq!(res.hits[0].path, "src/components/button.tsx");
        assert!(!res.hits.iter().any(|h| h.path.ends_with('/')));
        // Also matches the `btn` folder!
        assert_eq!(res.folders[0].path, "btn");
        assert_eq!(res.folders[0].children.len(), 1);
        assert_eq!(res.folders[0].children[0].path, "btn/other.ts");
    }

    #[test]
    fn optimal_dp_aligns_segment_instead_of_greedy_earlier_char() {
        let paths = s(&[
            "web/src/components/code-surface/find-bar/index.tsx",
            "web/src/components/code-surface/find-bar/libs.ts",
            "web/src/components/code-surface/find-bar/types.ts",
        ]);
        let res = filter_paths(&paths, "find-bar", 20);
        assert_eq!(
            res.folders[0].path,
            "web/src/components/code-surface/find-bar"
        );
        // Must match the `find-bar` segment starting at index 32, NOT `f` inside `code-surface`!
        let start = "web/src/components/code-surface/".len() as u32;
        assert_eq!(
            res.folders[0].positions,
            (start..start + 8).collect::<Vec<_>>()
        );
        // Automatically populates all 3 direct files!
        assert_eq!(res.folders[0].file_count, 3);
        assert_eq!(res.folders[0].direct_count, 3);
        assert_eq!(res.folders[0].children.len(), 3);
        assert_eq!(
            res.folders[0].children[0].path,
            "web/src/components/code-surface/find-bar/index.tsx"
        );
    }

    #[test]
    fn trailing_slash_browses_folder_and_root() {
        let paths = s(&[
            "crates/alder/src/main.rs",
            "web/src/components/find-bar/index.tsx",
            "web/src/components/find-bar/libs.ts",
            "README.md",
        ]);

        let browse = filter_paths(&paths, "find-bar/", 50);
        assert!(browse.folder_browse);
        assert!(browse.hits.is_empty());
        assert_eq!(browse.folders[0].path, "web/src/components/find-bar");
        assert_eq!(browse.folders[0].children.len(), 2);

        let root = filter_paths(&paths, "/", 50);
        assert!(root.folder_browse);
        assert_eq!(root.folders.len(), 1);
        assert_eq!(root.folders[0].path, "");
        assert_eq!(root.folders[0].direct_count, 3); // crates, web, README.md
        assert!(root.folders[0].children[0].is_dir);

        let dot_root = filter_paths(&paths, "./", 50);
        assert!(dot_root.folder_browse);
        assert_eq!(dot_root.folders[0].path, "");
        assert_eq!(dot_root.folders[0].direct_count, 3);
    }

    #[test]
    fn supports_multi_token_slash_paths_and_root_anchor() {
        let paths = s(&[
            "crates/alder/src/main.rs",
            "web/src/modules/files/components/quick-open/index.tsx",
            "web/src/modules/files/index.tsx",
            "web/src/modules/git/index.tsx",
        ]);

        // Space-separated tokens in any order
        let multi = filter_paths(&paths, "index quick", 20);
        assert_eq!(
            multi.hits[0].path,
            "web/src/modules/files/components/quick-open/index.tsx"
        );

        // Slash path `dir/file`
        let slash = filter_paths(&paths, "quick-open/index", 20);
        assert_eq!(
            slash.hits[0].path,
            "web/src/modules/files/components/quick-open/index.tsx"
        );

        // Root-anchored query `/crates` only matches paths starting with `crates`
        let anchored = filter_paths(&paths, "/crates", 20);
        assert_eq!(anchored.hits.len(), 1);
        assert_eq!(anchored.hits[0].path, "crates/alder/src/main.rs");
        assert!(
            anchored
                .folders
                .iter()
                .all(|f| f.path.starts_with("crates"))
        );

        // Leading `./` and Windows backslashes normalize cleanly
        let dotted = filter_paths(&paths, "./crates\\alder\\src\\main.rs", 20);
        assert_eq!(dotted.hits[0].path, "crates/alder/src/main.rs");
    }

    #[test]
    fn tracks_exact_utf16_positions_for_unicode_paths() {
        let paths = s(&["src/app.ts", "文档/架构设计.md"]);
        let res = filter_paths(&paths, "架设", 10);
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.hits[0].path, "文档/架构设计.md");
        // "文档/" = 3 UTF-16 units -> '架' at 3, '设' at 5
        assert_eq!(res.hits[0].positions, vec![3, 5]);
    }

    #[test]
    fn handles_large_monorepo_pathlist_quickly() {
        // 100,000 files across 5,000 directories (20 files each) in tree-sorted order.
        let mut paths = Vec::with_capacity(100_000);
        for pkg in 0..50 {
            for comp in 0..100 {
                for f in 0..20 {
                    paths.push(format!(
                        "packages/pkg-{pkg:02}/components/comp-{comp:03}/file-{f:02}.tsx"
                    ));
                }
            }
        }
        let list = PathList::new(paths, false);
        let res = filter_path_list(&list, "comp-042", 80);
        assert_eq!(res.total, 100_000);
        assert!(!res.folders.is_empty());
        assert!(res.folders[0].path.ends_with("comp-042"));
        assert_eq!(res.folders[0].file_count, 20);
        assert_eq!(res.folders[0].children.len(), INLINE_CHILD_LIMIT);

        let browse = filter_path_list(&list, "pkg-12/comp-042/", 80);
        assert!(browse.folder_browse);
        assert_eq!(
            browse.folders[0].path,
            "packages/pkg-12/components/comp-042"
        );
        assert_eq!(browse.folders[0].children.len(), 20);
    }
}

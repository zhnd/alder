//! Optimal dynamic-programming fuzzy scorer (shared DP engine for both fast
//! ASCII paths and full Unicode paths with exact UTF-16 highlight offsets).

use super::query::ParsedToken;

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

#[derive(Default)]
struct DpBuffers {
    /// Flat DP score tables (`m * n`): `match_tbl` = matched at `(j, i)`, `best_tbl` = best up to `(j, i)`.
    match_tbl: Vec<i32>,
    best_tbl: Vec<i32>,
    char_bonus: Vec<i32>,
    dp_cols: Vec<usize>,
}

/// Reusable scratch buffers (zero per-path allocations during 300k-path scans).
#[derive(Default)]
pub(super) struct Scratch {
    pub(super) positions: Vec<u32>,
    token_pos: Vec<u32>,
    split_pos_a: Vec<u32>,
    split_pos_b: Vec<u32>,
    dp: DpBuffers,
    unicode_chars: Vec<(char, char, u32)>,
}

pub(super) fn score_target(
    path: &str,
    tokens: &[ParsedToken],
    scratch: &mut Scratch,
) -> Option<f64> {
    scratch.positions.clear();
    let is_ascii = path.is_ascii();
    let mut total_score = 0.0;

    if tokens.len() == 1 {
        total_score = score_single_token(path, is_ascii, &tokens[0], scratch, true)?;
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
            let dst = if write_direct {
                &mut scratch.positions
            } else {
                &mut scratch.token_pos
            };
            dst.clear();
            dst.extend_from_slice(&scratch.split_pos_a);
            dst.extend_from_slice(&scratch.split_pos_b);
            Some(sb)
        }
        (Some(sb), None) => {
            let dst = if write_direct {
                &mut scratch.positions
            } else {
                &mut scratch.token_pos
            };
            dst.clear();
            dst.extend_from_slice(&scratch.split_pos_a);
            dst.extend_from_slice(&scratch.split_pos_b);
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

/// Shared optimal DP alignment + backtracking over `dp.char_bonus` (length `n`).
/// Populates `dp.dp_cols` with the `m` matched character indices and returns the score.
fn solve_dp<F>(
    n: usize,
    m: usize,
    root_anchored: bool,
    dp: &mut DpBuffers,
    matches: F,
) -> Option<f64>
where
    F: Fn(usize, usize) -> bool,
{
    let total_cells = m * n;
    dp.match_tbl.clear();
    dp.match_tbl.resize(total_cells, NEG_INF);
    dp.best_tbl.clear();
    dp.best_tbl.resize(total_cells, NEG_INF);

    let mut best_so_far = NEG_INF;
    let row0_limit = if root_anchored { 1 } else { n };
    for i in 0..n {
        if best_so_far > NEG_INF {
            best_so_far += PENALTY_GAP_EXTEND;
        }
        if i < row0_limit && matches(i, 0) {
            let s = dp.char_bonus[i];
            dp.match_tbl[i] = s;
            if s > best_so_far {
                best_so_far = s;
            }
        }
        dp.best_tbl[i] = best_so_far;
    }

    for j in 1..m {
        let row = j * n;
        let prev_row = (j - 1) * n;
        let mut best_row = NEG_INF;
        for i in j..n {
            if best_row > NEG_INF {
                best_row += PENALTY_GAP_EXTEND;
            }
            if matches(i, j) {
                let prev_consec = dp.match_tbl[prev_row + i - 1];
                let prev_best = dp.best_tbl[prev_row + i - 1];
                let consec_score = if prev_consec > NEG_INF {
                    prev_consec + SCORE_CONSECUTIVE + dp.char_bonus[i]
                } else {
                    NEG_INF
                };
                let gap_score = if prev_best > NEG_INF {
                    prev_best + PENALTY_GAP_START + dp.char_bonus[i]
                } else {
                    NEG_INF
                };
                let s = consec_score.max(gap_score);
                dp.match_tbl[row + i] = s;
                if s > best_row {
                    best_row = s;
                }
            }
            dp.best_tbl[row + i] = best_row;
        }
    }

    let last_row = (m - 1) * n;
    let mut best_end = 0usize;
    let mut best_val = NEG_INF;
    for i in (m - 1)..n {
        let v = dp.match_tbl[last_row + i];
        if v > best_val {
            best_val = v;
            best_end = i;
        }
    }
    if best_val <= NEG_INF {
        return None;
    }

    dp.dp_cols.clear();
    dp.dp_cols.resize(m, 0);
    let mut col = best_end;
    dp.dp_cols[m - 1] = col;
    for j in (1..m).rev() {
        let cur_score = dp.match_tbl[j * n + col];
        let bonus = dp.char_bonus[col];
        let prev_row = (j - 1) * n;
        if dp.match_tbl[prev_row + col - 1] > NEG_INF
            && dp.match_tbl[prev_row + col - 1] + SCORE_CONSECUTIVE + bonus == cur_score
        {
            col -= 1;
        } else {
            let mut best_p = j - 1;
            let mut best_ps = NEG_INF;
            for p in (j - 1)..col {
                let s = dp.match_tbl[prev_row + p] + (col - 1 - p) as i32 * PENALTY_GAP_EXTEND;
                if s >= best_ps {
                    best_ps = s;
                    best_p = p;
                }
            }
            col = best_p;
        }
        dp.dp_cols[j - 1] = col;
    }
    Some(f64::from(best_val))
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
        scratch.dp.char_bonus.clear();
        scratch.dp.char_bonus.reserve(n);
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
            scratch.dp.char_bonus.push(b);
        }
        let s = solve_dp(n, m, root_anchored, &mut scratch.dp, |i, j| {
            bytes[i].to_ascii_lowercase() == q[j]
        })?;
        scratch.token_pos.clear();
        for &col in &scratch.dp.dp_cols {
            scratch.token_pos.push(col as u32);
        }
        s
    } else {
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

    if first >= base_start {
        bonus += 65.0;
    }

    if base.len() >= q.len()
        && base[..q.len()]
            .iter()
            .zip(q.iter())
            .all(|(&a, &b)| a.to_ascii_lowercase() == b)
    {
        bonus += 35.0;
        if base.len() == q.len() {
            bonus += 70.0;
        } else if base[q.len()] == b'.' {
            bonus += 55.0;
        }
    }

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

    let n = scratch.unicode_chars.len();
    let m = q.len();
    if m == 0 || n < m {
        return None;
    }
    if root_anchored && scratch.unicode_chars[0].1 != q[0] {
        return None;
    }
    {
        let mut j = usize::from(root_anchored);
        for &(_, lower, _) in &scratch.unicode_chars[usize::from(root_anchored)..] {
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

    let dp_score = if n <= MAX_DP_HAYSTACK && m <= MAX_DP_NEEDLE {
        let chars = &scratch.unicode_chars;
        scratch.dp.char_bonus.clear();
        scratch.dp.char_bonus.reserve(n);
        for i in 0..n {
            let (raw, lower, _) = chars[i];
            let mut b = SCORE_MATCH_BASE;
            if i == 0 || chars[i - 1].1 == '/' {
                b += SCORE_SEG_START;
            } else if is_word_sep_char(chars[i - 1].1) {
                b += SCORE_WORD_START;
            } else if raw != lower && chars[i - 1].0 == chars[i - 1].1 {
                b += SCORE_CAMEL;
            }
            if i >= base_start_idx {
                b += SCORE_IN_BASE;
            }
            scratch.dp.char_bonus.push(b);
        }
        solve_dp(n, m, root_anchored, &mut scratch.dp, |i, j| {
            chars[i].1 == q[j]
        })?
    } else {
        scratch.dp.dp_cols.clear();
        let mut j = 0;
        for (i, &(_, lower, _)) in scratch.unicode_chars.iter().enumerate() {
            if j == m {
                break;
            }
            if lower == q[j] {
                scratch.dp.dp_cols.push(i);
                j += 1;
            }
        }
        if j != m {
            return None;
        }
        (m as f64) * 10.0
    };

    scratch.token_pos.clear();
    for &idx in &scratch.dp.dp_cols {
        scratch.token_pos.push(scratch.unicode_chars[idx].2);
    }

    let chars = &scratch.unicode_chars;
    let mut bonus = 0.0;
    let first = scratch.dp.dp_cols[0];
    let last = *scratch.dp.dp_cols.last().unwrap();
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

//! `@pierre/trees` default comparator: directories before files at every level;
//! segments compared case-insensitively with natural number ordering; ties broken
//! by the raw segment.

use std::cmp::Ordering;

#[derive(Debug, PartialEq, Eq)]
enum Token {
    Text(String),
    Num(u64),
}

struct SegKey {
    raw_end: usize, // byte range of the segment in `Entry::path`
    raw_start: usize,
    lower: String,
    tokens: Vec<Token>,
}

pub(super) struct Entry {
    pub(super) path: String,
    pub(super) is_dir: bool,
    segs: Vec<SegKey>,
}

impl Entry {
    pub(super) fn new(path: String, is_dir: bool) -> Self {
        let mut segs = Vec::new();
        let mut start = 0;
        for seg in path.split('/') {
            let lower = seg.to_lowercase();
            segs.push(SegKey {
                raw_start: start,
                raw_end: start + seg.len(),
                tokens: natural_tokens(&lower),
                lower,
            });
            start += seg.len() + 1;
        }
        Self { path, is_dir, segs }
    }

    fn raw(&self, i: usize) -> &str {
        &self.path[self.segs[i].raw_start..self.segs[i].raw_end]
    }

    /// 1 = directory-like at this depth, 0 = file.
    fn kind_at(&self, depth: usize) -> u8 {
        if depth != self.segs.len() - 1 || self.is_dir {
            1
        } else {
            0
        }
    }
}

fn natural_tokens(s: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let (mut i, mut start) = (0, 0);
    while i < b.len() {
        while i < b.len() && !b[i].is_ascii_digit() {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        if i > start {
            out.push(Token::Text(s[start..i].to_string()));
        }
        let mut n: u64 = 0;
        while i < b.len() && b[i].is_ascii_digit() {
            n = n.saturating_mul(10).saturating_add(u64::from(b[i] - b'0'));
            i += 1;
        }
        out.push(Token::Num(n));
        start = i;
    }
    if start < b.len() || out.is_empty() {
        out.push(Token::Text(s[start..].to_string()));
    }
    out
}

fn compare_tokens(a: &[Token], b: &[Token]) -> Ordering {
    for (x, y) in a.iter().zip(b) {
        if x == y {
            continue;
        }
        let o = match (x, y) {
            (Token::Num(m), Token::Num(n)) => m.cmp(n),
            // JS compares String(token): numbers stringify to their digits
            _ => token_str(x).cmp(&token_str(y)),
        };
        if o != Ordering::Equal {
            return o;
        }
    }
    a.len().cmp(&b.len())
}

fn token_str(t: &Token) -> std::borrow::Cow<'_, str> {
    match t {
        Token::Text(s) => s.into(),
        Token::Num(n) => n.to_string().into(),
    }
}

fn compare_segments(a: &SegKey, b: &SegKey) -> Ordering {
    let plain = |k: &SegKey| k.tokens.len() == 1 && matches!(k.tokens[0], Token::Text(_));
    if plain(a) && plain(b) {
        return a.lower.cmp(&b.lower);
    }
    compare_tokens(&a.tokens, &b.tokens).then_with(|| a.lower.cmp(&b.lower))
}

pub(super) fn compare_entries(a: &Entry, b: &Entry) -> Ordering {
    let shared = a.segs.len().min(b.segs.len());
    for d in 0..shared {
        let (ra, rb) = (a.raw(d), b.raw(d));
        if ra == rb {
            continue;
        }
        let (ka, kb) = (a.kind_at(d), b.kind_at(d));
        if ka != kb {
            return kb.cmp(&ka); // directories first
        }
        return compare_segments(&a.segs[d], &b.segs[d]).then_with(|| ra.cmp(rb));
    }
    a.segs
        .len()
        .cmp(&b.segs.len())
        .then_with(|| b.is_dir.cmp(&a.is_dir))
}

/// Compare a stored path string (trailing `/` for empty dirs) against a parsed
/// [`Entry`] without allocating `SegKey`s for shared prefix segments.
pub(super) fn compare_path_to_entry(path: &str, b: &Entry) -> Ordering {
    let (raw_path, a_is_dir) = match path.strip_suffix('/') {
        Some(dir) => (dir, true),
        None => (path, false),
    };
    let mut a_segs = raw_path.split('/').peekable();
    for d in 0..b.segs.len() {
        let Some(ra) = a_segs.next() else {
            return Ordering::Less;
        };
        let rb = b.raw(d);
        if ra == rb {
            continue;
        }
        let ka = if a_segs.peek().is_some() || a_is_dir {
            1
        } else {
            0
        };
        let kb = b.kind_at(d);
        if ka != kb {
            return kb.cmp(&ka);
        }
        let lower = ra.to_lowercase();
        let a_key = SegKey {
            raw_start: 0,
            raw_end: ra.len(),
            tokens: natural_tokens(&lower),
            lower,
        };
        return compare_segments(&a_key, &b.segs[d]).then_with(|| ra.cmp(rb));
    }
    if a_segs.peek().is_some() {
        Ordering::Greater
    } else {
        b.is_dir.cmp(&a_is_dir)
    }
}

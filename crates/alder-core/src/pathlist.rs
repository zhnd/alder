//! The whole worktree as a flat, presorted path list for `@pierre/trees`.
//!
//! The walk is parallel (ignore's walker, honoring all .gitignore files), and
//! the sort reproduces @pierre/trees' default comparator so the page can use
//! `preparePresortedFileTreeInput` and skip sorting entirely.

use std::cmp::Ordering;
use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering as AtomicOrdering};

use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;
use serde::Serialize;

use crate::{Result, paths, worktree};

/// Stop collecting beyond this many entries; the client shows a notice.
pub const MAX_PATHS: usize = 300_000;

/// One directory in a [`PathList`], pointing to the contiguous slice of entries
/// under it (guaranteed by `PathList`'s DFS tree ordering).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DirSpan {
    /// Directory path relative to worktree root, without trailing slash.
    pub path: String,
    /// Inclusive start index in `PathList::paths`.
    pub start: usize,
    /// Exclusive end index in `PathList::paths`.
    pub end: usize,
    /// Total number of non-directory file entries inside this directory subtree.
    pub file_count: usize,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct PathList {
    /// Files as `a/b.rs`; empty directories as `a/empty/` (trailing slash).
    pub paths: Vec<String>,
    pub truncated: bool,
    /// Changes when `paths` does (a hash of them, under 2^53 so the page reads
    /// it exactly): the page passes it back to get no list when nothing changed.
    pub version: u64,
    /// Cached count of non-directory file entries in `self.paths` (O(1) for Quick Open).
    #[serde(skip)]
    #[ts(skip)]
    file_count: usize,
    /// Lazy directory index built once on first Quick Open search.
    #[serde(skip)]
    #[ts(skip)]
    dirs: OnceLock<Vec<DirSpan>>,
    /// Lazy lexicographically-sorted index into `self.paths` (8 bytes/entry, zero string copies)
    /// for O(log N) exact file lookup and O(log N + k) directory-prefix scans.
    #[serde(skip)]
    #[ts(skip)]
    lex_index: OnceLock<Vec<usize>>,
}

impl PathList {
    pub(crate) fn new(paths: Vec<String>, truncated: bool) -> Self {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        paths.hash(&mut h);
        truncated.hash(&mut h);
        let version = h.finish() & ((1 << 53) - 1);
        let file_count = paths.iter().filter(|p| !p.ends_with('/')).count();
        Self {
            paths,
            truncated,
            version,
            file_count,
            dirs: OnceLock::new(),
            lex_index: OnceLock::new(),
        }
    }

    /// Number of non-directory files in `self.paths` (cached at construction).
    pub(crate) fn file_count(&self) -> usize {
        self.file_count
    }

    #[doc(hidden)]
    pub fn from_parts(paths: Vec<String>, truncated: bool, version: u64) -> Self {
        let file_count = paths.iter().filter(|p| !p.ends_with('/')).count();
        Self {
            paths,
            truncated,
            version,
            file_count,
            dirs: OnceLock::new(),
            lex_index: OnceLock::new(),
        }
    }

    /// Indices into `self.paths` sorted lexicographically, built lazily once per `PathList`.
    fn lex_index(&self) -> &[usize] {
        self.lex_index.get_or_init(|| {
            let mut idx: Vec<usize> = (0..self.paths.len()).collect();
            idx.sort_unstable_by(|&a, &b| self.paths[a].as_str().cmp(self.paths[b].as_str()));
            idx
        })
    }

    /// O(log N) exact file membership check against `self.paths` (excludes empty dir markers).
    pub(crate) fn contains_file(&self, path: &str) -> bool {
        if path.is_empty() || path.ends_with('/') {
            return false;
        }
        let idx = self.lex_index();
        idx.binary_search_by(|&i| self.paths[i].as_str().cmp(path))
            .is_ok()
    }

    /// O(log N + k) direct non-directory file children inside `dir` (pass `""` for root).
    pub(crate) fn direct_files_in_dir(&self, dir: &str) -> Vec<&str> {
        let idx = self.lex_index();
        let mut out = Vec::new();
        if dir.is_empty() {
            for &i in idx {
                let p = self.paths[i].as_str();
                if !p.ends_with('/') && !p.contains('/') {
                    out.push(p);
                }
            }
            return out;
        }
        let prefix = format!("{dir}/");
        let start = idx.partition_point(|&i| self.paths[i].as_str() < prefix.as_str());
        for &i in &idx[start..] {
            let p = self.paths[i].as_str();
            let Some(rest) = p.strip_prefix(&prefix) else {
                break;
            };
            if !rest.is_empty() && !rest.contains('/') {
                out.push(p);
            }
        }
        out
    }

    /// All unique directories implied by `self.paths` (including empty dirs),
    /// lazily indexed in a single O(N) pass and cached for the lifetime of this `PathList`.
    pub(crate) fn dirs(&self) -> &[DirSpan] {
        self.dirs.get_or_init(|| build_dir_spans(&self.paths))
    }

    /// Direct children (files and immediate subfolders) inside `dir` (pass `""` for root)
    /// over `self.paths[start..end]`. Returns `(children, total_direct_count)`.
    ///
    /// When `files_first` is true (inline folder preview), direct files come first while
    /// reserving up to 2 slots for subfolders when both exist. When false (explicit folder
    /// browse `dir/`), subfolders come first in Explorer tree order.
    pub(crate) fn direct_children(
        &self,
        dir: &str,
        start: usize,
        end: usize,
        files_first: bool,
        limit: usize,
    ) -> (Vec<(String, bool)>, usize) {
        direct_children_in_slice(&self.paths[start..end], dir, files_first, limit)
    }
}

/// Build contiguous `[start..end)` spans and recursive file counts for every unique directory
/// in a presorted `PathList::paths` slice in one linear pass.
pub(crate) fn build_dir_spans(paths: &[String]) -> Vec<DirSpan> {
    struct Frame {
        seg: String,
        path: String,
        start: usize,
        file_count: usize,
    }

    let mut stack: Vec<Frame> = Vec::new();
    let mut out: Vec<DirSpan> = Vec::new();

    for (idx, raw) in paths.iter().enumerate() {
        let is_empty_dir = raw.ends_with('/');
        let dir_slice = if is_empty_dir {
            &raw[..raw.len() - 1]
        } else {
            match raw.rsplit_once('/') {
                Some((parent, _)) => parent,
                None => "",
            }
        };

        let mut segs: Vec<&str> = Vec::new();
        if !dir_slice.is_empty() {
            segs.extend(dir_slice.split('/'));
        }

        let mut common = 0usize;
        while common < stack.len() && common < segs.len() && stack[common].seg == segs[common] {
            common += 1;
        }

        while stack.len() > common {
            let popped = stack.pop().unwrap();
            if let Some(parent) = stack.last_mut() {
                parent.file_count += popped.file_count;
            }
            out.push(DirSpan {
                path: popped.path,
                start: popped.start,
                end: idx,
                file_count: popped.file_count,
            });
        }

        for &seg in &segs[common..] {
            let full = match stack.last() {
                Some(parent) => format!("{}/{seg}", parent.path),
                None => seg.to_owned(),
            };
            stack.push(Frame {
                seg: seg.to_owned(),
                path: full,
                start: idx,
                file_count: 0,
            });
        }

        if !is_empty_dir && let Some(leaf) = stack.last_mut() {
            leaf.file_count += 1;
        }
    }

    let end = paths.len();
    while let Some(popped) = stack.pop() {
        if let Some(parent) = stack.last_mut() {
            parent.file_count += popped.file_count;
        }
        out.push(DirSpan {
            path: popped.path,
            start: popped.start,
            end,
            file_count: popped.file_count,
        });
    }

    out
}

pub(crate) fn direct_children_in_slice(
    slice: &[String],
    dir: &str,
    files_first: bool,
    limit: usize,
) -> (Vec<(String, bool)>, usize) {
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    let mut subfolders: Vec<String> = Vec::new();
    let mut files: Vec<String> = Vec::new();
    let mut last_sub: Option<&str> = None;

    for raw in slice {
        let Some(rest) = raw.strip_prefix(&prefix) else {
            continue;
        };
        if rest.is_empty() {
            continue;
        }
        if let Some(slash) = rest.find('/') {
            let name = &rest[..slash];
            if !name.is_empty() && last_sub != Some(name) {
                last_sub = Some(name);
                subfolders.push(if prefix.is_empty() {
                    name.to_owned()
                } else {
                    format!("{prefix}{name}")
                });
            }
        } else {
            files.push(raw.clone());
        }
    }

    let total = subfolders.len() + files.len();
    if limit == 0 {
        return (Vec::new(), total);
    }

    let mut out = Vec::with_capacity(total.min(limit));
    if files_first {
        // Inline preview: prioritize direct files, but reserve up to 2 slots for subfolders
        // when both files and subfolders exist so subdirectories remain discoverable.
        let sub_reserve = if !files.is_empty() && !subfolders.is_empty() && total > limit {
            subfolders.len().min(2).min(limit)
        } else {
            0
        };
        let file_cap = limit.saturating_sub(sub_reserve);
        for f in files.into_iter().take(file_cap) {
            out.push((f, false));
        }
        let rem = limit.saturating_sub(out.len());
        for d in subfolders.into_iter().take(rem) {
            out.push((d, true));
        }
    } else {
        // Explicit folder browse (`dir/`): Explorer order (subfolders first, then files).
        for d in subfolders.into_iter().take(limit) {
            out.push((d, true));
        }
        let rem = limit.saturating_sub(out.len());
        for f in files.into_iter().take(rem) {
            out.push((f, false));
        }
    }
    (out, total)
}

pub fn list_all(root: &Path) -> Result<PathList> {
    let collected: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::with_capacity(4096));
    let count = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);

    WalkBuilder::new(root)
        .hidden(false)
        .follow_links(false)
        // a plain folder's .gitignore files still hide what they list
        .require_git(worktree::in_repository(root))
        .filter_entry(|e| e.file_name() != ".git")
        .build_parallel()
        .run(|| {
            // Per-thread buffer, flushed in batches and on drop, to keep lock traffic low.
            let mut local = FlushOnDrop {
                buf: Vec::with_capacity(1024),
                into: &collected,
            };
            let count = &count;
            let truncated = &truncated;
            Box::new(move |item| {
                let Ok(entry) = item else {
                    return WalkState::Continue;
                };
                if entry.depth() == 0 {
                    return WalkState::Continue;
                }
                if count.fetch_add(1, AtomicOrdering::Relaxed) >= MAX_PATHS {
                    truncated.store(true, AtomicOrdering::Relaxed);
                    return WalkState::Quit;
                }
                let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
                if let Some(rel) = paths::to_rel(root, entry.path()) {
                    local.buf.push((rel, is_dir));
                }
                if local.buf.len() >= 1024 {
                    local.flush();
                }
                WalkState::Continue
            })
        });
    let entries = collected.into_inner();
    Ok(build(entries, truncated.load(AtomicOrdering::Relaxed)))
}

/// `last` (an earlier [`list_all`]) brought up to date after the root-relative
/// `changed` paths were created, removed or renamed: each is dropped with
/// everything under it, then what is on disk now is added back (a folder by
/// walking just that folder, under the same ignore rules). The watcher only
/// reports paths that are not ignored, and a changed `.gitignore` makes it
/// ask for a whole walk instead. A truncated list is walked again.
///
/// The list stays in order: the few new entries are put in place, so a change
/// costs a few milliseconds where sorting the whole list again takes ~30 ms
/// for 30,000 paths, and a walk ~100 ms.
pub fn patch(root: &Path, last: &PathList, changed: &[String]) -> Result<PathList> {
    if last.truncated {
        return list_all(root);
    }
    let changed_roots = collapse_prefixes(changed);
    if changed_roots.is_empty() {
        return Ok(PathList::new(last.paths.clone(), false));
    }
    let changed_set: HashSet<&str> = changed_roots.iter().map(String::as_str).collect();
    let changed_at = |path: &str| {
        if changed_set.contains(path) {
            return true;
        }
        let mut cur = path;
        while let Some((parent, _)) = cur.rsplit_once('/') {
            if changed_set.contains(parent) {
                return true;
            }
            cur = parent;
        }
        false
    };
    let mut kept: Vec<String> = last
        .paths
        .iter()
        .filter(|p| !changed_at(p.strip_suffix('/').unwrap_or(p)))
        .cloned()
        .collect();
    let Some(found) = on_disk(root, &changed_roots, MAX_PATHS) else {
        return list_all(root);
    };
    // Folders that may have become empty or stopped being empty: an empty one
    // is listed as `dir/`, one holding anything is implied by its entries.
    let mut dirs: HashSet<String> = found
        .iter()
        .filter(|(_, is_dir)| *is_dir)
        .map(|(p, _)| p.clone())
        .collect();
    for rel in &changed_roots {
        let mut dir = rel.as_str();
        while let Some((parent, _)) = dir.rsplit_once('/') {
            dir = parent;
            if !dirs.contains(dir) && root.join(dir).is_dir() {
                dirs.insert(dir.to_string());
            }
        }
    }
    let mut holding: HashSet<String> = HashSet::new();
    let mut note = |path: &str| {
        let mut dir = path;
        while let Some((parent, _)) = dir.rsplit_once('/') {
            dir = parent;
            if dirs.contains(dir) && !holding.contains(dir) {
                holding.insert(dir.to_string());
            }
        }
    };
    for p in &kept {
        note(p.strip_suffix('/').unwrap_or(p));
    }
    for (p, _) in &found {
        note(p);
    }
    let mut listed_empty: HashSet<String> = HashSet::new();
    kept.retain(|p| match p.strip_suffix('/') {
        Some(dir) if dirs.contains(dir) => {
            let empty = !holding.contains(dir);
            if empty {
                listed_empty.insert(dir.to_string());
            }
            empty
        }
        _ => true,
    });
    let mut added: Vec<(String, bool)> = found.into_iter().filter(|(_, is_dir)| !is_dir).collect();
    added.extend(
        dirs.into_iter()
            .filter(|d| !holding.contains(d) && !listed_empty.contains(d))
            .map(|d| (d, true)),
    );
    added.sort_unstable();
    added.dedup();
    if kept.len() + added.len() > MAX_PATHS {
        return list_all(root);
    }
    if added.is_empty() {
        return Ok(PathList::new(kept, false));
    }
    if added.len() > MAX_PATCH_INSERTS {
        // many new entries: one sort is cheaper than finding each one's place
        let mut entries: Vec<(String, bool)> = kept
            .into_iter()
            .map(|p| match p.strip_suffix('/') {
                Some(dir) => (dir.to_string(), true),
                None => (p, false),
            })
            .collect();
        entries.extend(added);
        return Ok(build(entries, false));
    }
    let mut added: Vec<Entry> = added.into_iter().map(|(p, d)| Entry::new(p, d)).collect();
    added.sort_unstable_by(compare_entries);
    // Find every insertion index with O(K log N) lazy comparisons, then merge
    // in a single O(N + K) pass instead of shifting `kept` on every insert.
    let mut positions = Vec::with_capacity(added.len());
    let mut at = 0;
    for e in &added {
        at += kept[at..].partition_point(|p| compare_path_to_entry(p, e) == Ordering::Less);
        positions.push(at);
    }
    let mut merged = Vec::with_capacity(kept.len() + added.len());
    let mut kept_it = kept.into_iter();
    let mut consumed = 0;
    for (idx, e) in positions.into_iter().zip(added) {
        if idx > consumed {
            merged.extend(kept_it.by_ref().take(idx - consumed));
            consumed = idx;
        }
        merged.push(if e.is_dir {
            format!("{}/", e.path)
        } else {
            e.path
        });
    }
    merged.extend(kept_it);
    Ok(PathList::new(merged, false))
}

/// Past this many new entries [`patch`] sorts the whole list once.
const MAX_PATCH_INSERTS: usize = 2_000;

/// Normalize changed paths and drop any path already covered by an ancestor in the list.
fn collapse_prefixes(changed: &[String]) -> Vec<String> {
    let mut norm: Vec<&str> = changed
        .iter()
        .map(|s| s.trim_end_matches('/'))
        .filter(|s| !s.is_empty())
        .collect();
    norm.sort_unstable();
    let mut out: Vec<String> = Vec::with_capacity(norm.len());
    for p in norm {
        if out.last().is_some_and(|prev| is_at_or_under(p, prev)) {
            continue;
        }
        out.push(p.to_string());
    }
    out
}

/// Whether `path` is `dir` or inside it (both root-relative).
fn is_at_or_under(path: &str, dir: &str) -> bool {
    path.strip_prefix(dir)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// What [`list_all`] would list at and under each of `changed` now: files,
/// and folders (marked `true`) whether or not they hold anything. Returns
/// `None` if walking exceeds `max_entries`, so the caller falls back to a full walk.
fn on_disk(root: &Path, changed: &[String], max_entries: usize) -> Option<Vec<(String, bool)>> {
    let in_repo = worktree::in_repository(root);
    let mut found = Vec::new();
    for rel in changed {
        if paths::has_git_component(Path::new(rel)) {
            continue;
        }
        let abs = root.join(rel);
        let Ok(meta) = abs.symlink_metadata() else {
            continue; // gone
        };
        if found.len() >= max_entries {
            return None;
        }
        if !meta.is_dir() {
            found.push((rel.clone(), false));
            continue;
        }
        found.push((rel.clone(), true));
        for entry in WalkBuilder::new(&abs)
            .hidden(false)
            .follow_links(false)
            .require_git(in_repo)
            .filter_entry(|e| e.file_name() != ".git")
            .build()
            .flatten()
        {
            if entry.depth() == 0 {
                continue;
            }
            if found.len() >= max_entries {
                return None;
            }
            let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
            if let Some(rel) = paths::to_rel(root, entry.path()) {
                found.push((rel, is_dir));
            }
        }
    }
    Some(found)
}

struct FlushOnDrop<'a> {
    buf: Vec<(String, bool)>,
    into: &'a Mutex<Vec<(String, bool)>>,
}

impl FlushOnDrop<'_> {
    fn flush(&mut self) {
        self.into.lock().append(&mut self.buf);
    }
}

impl Drop for FlushOnDrop<'_> {
    fn drop(&mut self) {
        self.flush();
    }
}

fn build(entries: Vec<(String, bool)>, truncated: bool) -> PathList {
    // Directories that contain anything are implied by their children; only
    // empty directories need an explicit `dir/` entry.
    let mut has_child = std::collections::HashSet::new();
    for (p, _) in &entries {
        if let Some((parent, _)) = p.rsplit_once('/') {
            has_child.insert(parent.to_string());
        }
    }
    let mut keyed: Vec<Entry> = entries
        .into_iter()
        .filter(|(p, is_dir)| !*is_dir || !has_child.contains(p))
        .map(|(p, is_dir)| Entry::new(p, is_dir))
        .collect();
    keyed.sort_unstable_by(compare_entries);
    let paths = keyed
        .into_iter()
        .map(|e| {
            if e.is_dir {
                format!("{}/", e.path)
            } else {
                e.path
            }
        })
        .collect();
    PathList::new(paths, truncated)
}

// ---- @pierre/trees default comparator ------------------------------------
// Directories before files at every level; segments compared case-insensitively
// with natural number ordering; ties broken by the raw segment.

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

struct Entry {
    path: String,
    is_dir: bool,
    segs: Vec<SegKey>,
}

impl Entry {
    fn new(path: String, is_dir: bool) -> Self {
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

fn compare_entries(a: &Entry, b: &Entry) -> Ordering {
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
fn compare_path_to_entry(path: &str, b: &Entry) -> Ordering {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn sorted(input: &[(&str, bool)]) -> Vec<String> {
        build(
            input.iter().map(|(p, d)| (p.to_string(), *d)).collect(),
            false,
        )
        .paths
    }

    #[test]
    fn dirs_first_natural_case_insensitive() {
        let out = sorted(&[
            ("b.rs", false),
            ("src", true),
            ("src/file10.rs", false),
            ("src/file2.rs", false),
            ("Src2", true),
            ("README.md", false),
            ("a.rs", false),
            ("empty", true),
        ]);
        assert_eq!(
            out,
            vec![
                "empty/",
                "src/file2.rs",
                "src/file10.rs",
                "Src2/",
                "a.rs",
                "b.rs",
                "README.md"
            ]
        );
    }

    #[test]
    fn patch_matches_a_fresh_walk() {
        use std::fs;
        let root =
            std::env::temp_dir().join(format!("alder-pathlist-patch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let w = |p: &str| {
            let f = root.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, "x").unwrap();
        };
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".gitignore"), "build/\n*.log\n").unwrap();
        for p in [
            "a.rs",
            "src/lib.rs",
            "src/deep/one.rs",
            "src/deep/two.rs",
            "docs/readme.md",
        ] {
            w(p);
        }
        fs::create_dir_all(root.join("empty")).unwrap();
        let mut last = list_all(&root).unwrap();
        let mut check = |changed: &[&str]| -> u64 {
            let changed: Vec<String> = changed.iter().map(|s| s.to_string()).collect();
            let patched = patch(&root, &last, &changed).unwrap();
            let fresh = list_all(&root).unwrap();
            assert_eq!(patched.paths, fresh.paths, "after {changed:?}");
            assert_eq!(patched.version, fresh.version);
            last = patched;
            last.version
        };
        // a new file, and a new folder holding files and an ignored folder
        w("b.rs");
        w("new/x/y.rs");
        w("new/build/out.js");
        w("new/z.log");
        check(&["b.rs", "new"]);
        // the last file of a folder goes: the folder stays, empty
        fs::remove_file(root.join("docs/readme.md")).unwrap();
        check(&["docs/readme.md"]);
        // a file in a listed empty folder
        w("empty/now.rs");
        check(&["empty/now.rs"]);
        // a folder renamed
        fs::rename(root.join("src/deep"), root.join("src/shallow")).unwrap();
        check(&["src/deep", "src/shallow"]);
        // a folder removed with everything in it
        fs::remove_dir_all(root.join("new")).unwrap();
        let before = check(&["new"]);
        // a path that changed but is still there (a plain edit): same list, same version
        assert_eq!(check(&["a.rs"]), before);
        // more new entries than are worth placing one by one
        for i in 0..(MAX_PATCH_INSERTS + 10) {
            w(&format!("bulk/f{i}.rs"));
        }
        check(&["bulk"]);
        // a folder whose files are all ignored is listed empty
        w("logs/a.log");
        check(&["logs"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn compare_path_to_entry_matches_compare_entries() {
        let items = [
            "empty/",
            "src/",
            "src/file2.rs",
            "src/file10.rs",
            "src/sub/a.rs",
            "Src2/",
            "a.rs",
            "A.rs",
            "README.md",
        ];
        let entries: Vec<Entry> = items
            .iter()
            .map(|p| match p.strip_suffix('/') {
                Some(d) => Entry::new(d.to_string(), true),
                None => Entry::new((*p).to_string(), false),
            })
            .collect();
        for (i, p) in items.iter().enumerate() {
            for (j, b) in entries.iter().enumerate() {
                assert_eq!(
                    compare_path_to_entry(p, b),
                    compare_entries(&entries[i], b),
                    "mismatch comparing {p} vs {}",
                    items[j]
                );
            }
        }
        assert_eq!(
            collapse_prefixes(&[
                "src/a.rs".into(),
                "src".into(),
                "src/sub/b.rs".into(),
                "src2/c.rs".into(),
            ]),
            vec!["src".to_string(), "src2/c.rs".to_string()]
        );
    }

    #[test]
    fn dir_spans_and_direct_children_cover_nested_and_empty_dirs() {
        let list = build(
            [
                ("src/a/one.rs", false),
                ("src/a/two.rs", false),
                ("src/empty", true),
                ("src/lib.rs", false),
                ("src/main.rs", false),
                ("src2/x.rs", false),
                ("README.md", false),
            ]
            .into_iter()
            .map(|(p, d)| (p.to_string(), d))
            .collect(),
            false,
        );
        let dirs = list.dirs();
        let find = |p: &str| dirs.iter().find(|d| d.path == p).cloned().unwrap();

        let src_a = find("src/a");
        assert_eq!(src_a.file_count, 2);
        assert_eq!(
            &list.paths[src_a.start..src_a.end],
            ["src/a/one.rs", "src/a/two.rs"]
        );

        let src_empty = find("src/empty");
        assert_eq!(src_empty.file_count, 0);
        let (empty_children, empty_total) =
            list.direct_children("src/empty", src_empty.start, src_empty.end, true, 10);
        assert!(empty_children.is_empty());
        assert_eq!(empty_total, 0);

        let src = find("src");
        assert_eq!(src.file_count, 4);
        let (preview, total) = list.direct_children("src", src.start, src.end, true, 3);
        assert_eq!(total, 4);
        // files_first reserves slots for subfolders when truncated
        assert_eq!(
            preview,
            vec![
                ("src/lib.rs".into(), false),
                ("src/a".into(), true),
                ("src/empty".into(), true),
            ]
        );
        let (browse, browse_total) = list.direct_children("src", src.start, src.end, false, 10);
        assert_eq!(browse_total, 4);
        assert_eq!(
            browse,
            vec![
                ("src/a".into(), true),
                ("src/empty".into(), true),
                ("src/lib.rs".into(), false),
                ("src/main.rs".into(), false),
            ]
        );
    }
}

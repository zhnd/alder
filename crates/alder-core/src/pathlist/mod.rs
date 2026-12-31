//! The whole worktree as a flat, presorted path list for `@pierre/trees`.
//!
//! The walk is parallel (ignore's walker, honoring all .gitignore files), and
//! the sort reproduces @pierre/trees' default comparator so the page can use
//! `preparePresortedFileTreeInput` and skip sorting entirely.

mod index;
mod patch;
mod sort;

use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering as AtomicOrdering};

use ignore::{WalkBuilder, WalkState};
use parking_lot::Mutex;
use serde::Serialize;

pub(crate) use self::index::DirSpan;
use self::index::{build_dir_spans, direct_children_in_slice};
pub use self::patch::patch;
use self::sort::{Entry, compare_entries};
use crate::{Result, paths, worktree};

/// Stop collecting beyond this many entries; the client shows a notice.
pub const MAX_PATHS: usize = 300_000;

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

pub fn list_all(root: &Path) -> Result<PathList> {
    let collected: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::with_capacity(4096));
    let count = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);

    WalkBuilder::new(root)
        .hidden(false)
        .follow_links(false)
        .require_git(worktree::in_repository(root))
        .filter_entry(|e| e.file_name() != ".git")
        .build_parallel()
        .run(|| {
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

pub(super) fn build(entries: Vec<(String, bool)>, truncated: bool) -> PathList {
    // Directories that contain anything are implied by their children; only
    // empty directories need an explicit `dir/` entry. Borrow parent slices
    // instead of cloning up to 300k Strings into the HashSet.
    let keep: Vec<bool> = {
        let has_child: HashSet<&str> = entries
            .iter()
            .filter_map(|(p, _)| p.rsplit_once('/').map(|(parent, _)| parent))
            .collect();
        entries
            .iter()
            .map(|(p, is_dir)| !*is_dir || !has_child.contains(p.as_str()))
            .collect()
    };
    let mut keyed: Vec<Entry> = entries
        .into_iter()
        .zip(keep)
        .filter_map(|((p, is_dir), k)| k.then(|| Entry::new(p, is_dir)))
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

#[cfg(test)]
mod tests {
    use super::patch::{MAX_PATCH_INSERTS, collapse_prefixes};
    use super::sort::compare_path_to_entry;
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
        w("b.rs");
        w("new/x/y.rs");
        w("new/build/out.js");
        w("new/z.log");
        check(&["b.rs", "new"]);
        fs::remove_file(root.join("docs/readme.md")).unwrap();
        check(&["docs/readme.md"]);
        w("empty/now.rs");
        check(&["empty/now.rs"]);
        fs::rename(root.join("src/deep"), root.join("src/shallow")).unwrap();
        check(&["src/deep", "src/shallow"]);
        fs::remove_dir_all(root.join("new")).unwrap();
        let before = check(&["new"]);
        assert_eq!(check(&["a.rs"]), before);
        for i in 0..(MAX_PATCH_INSERTS + 10) {
            w(&format!("bulk/f{i}.rs"));
        }
        check(&["bulk"]);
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

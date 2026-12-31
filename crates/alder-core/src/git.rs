//! Change list (HEAD vs working tree, staged + unstaged + untracked) and per-file diffs.
//!
//! Each change also says what is staged (HEAD vs index) and what is not
//! (index vs working tree), with the HEAD and index blob ids, so the page can
//! show staged and unstaged changes apart, as VS Code does, and diff each part
//! on its own (`git_blob_diff`).
//!
//! A file diff is both sides of the file and the lines that changed
//! ([`crate::linediff`]); the page builds the hunks and draws them (@pierre/diffs).

use std::path::Path;

use serde::Serialize;

use crate::fs::{FileContent, read_path};
use crate::linediff::{LineChanges, line_changes};
use crate::{Error, Result, gitcli, paths};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    Added,
    Modified,
    Deleted,
    Renamed,
    Copied,
    TypeChanged,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Change {
    pub path: String,
    pub old_path: Option<String>,
    /// HEAD against the working tree, staged and unstaged together.
    pub kind: ChangeKind,
    /// HEAD against the index; `None` when nothing is staged.
    pub staged: Option<ChangeKind>,
    /// The index against the working tree; `None` when nothing is unstaged.
    pub unstaged: Option<ChangeKind>,
    /// The blob at HEAD (at `old_path` for a rename); `None` when there is
    /// none (a new file, an untracked one, a conflict, a submodule).
    pub head_oid: Option<String>,
    /// The blob in the index; `None` when there is none (a deletion staged,
    /// an untracked file, a conflict, a submodule).
    pub index_oid: Option<String>,
    /// `.gitattributes`' `linguist-generated`: `true` when set, `false` when
    /// explicitly unset, `null` when not given (the UI then guesses by name).
    pub generated: Option<bool>,
    /// Last modification time on disk (Unix epoch ms) for sorting by recent edits;
    /// `None` for deleted files or when the change list is too large to stat.
    pub mtime_ms: Option<u64>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FileDiff {
    pub path: String,
    pub old_path: Option<String>,
    /// `None` = file absent on that side (added / deleted).
    pub old: Option<FileContent>,
    pub new: Option<FileContent>,
    /// The lines that changed, when both sides are text (a missing side is
    /// empty); `None` when a side is binary or too large to show.
    pub changes: Option<LineChanges>,
}

impl FileDiff {
    pub fn new(
        path: String,
        old_path: Option<String>,
        old: Option<FileContent>,
        new: Option<FileContent>,
    ) -> Self {
        fn text(side: &Option<FileContent>) -> Option<&str> {
            match side {
                None => Some(""),
                Some(FileContent::Text { content, .. }) => Some(content),
                Some(_) => None,
            }
        }
        let changes = match (text(&old), text(&new)) {
            (Some(a), Some(b)) => Some(line_changes(a, b)),
            _ => None,
        };
        Self {
            path,
            old_path,
            old,
            new,
            changes,
        }
    }
}

pub fn status(root: &Path) -> Result<Vec<Change>> {
    let out = gitcli::run(
        root,
        &["status", "--porcelain=v2", "-z", "--untracked-files=all"],
    )?;
    let mut changes = parse_status_v2(&out);
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    mark_generated(root, &mut changes);
    fill_mtime(root, &mut changes);
    Ok(changes)
}

/// `last` (an earlier [`status`]) brought up to date after the root-relative
/// `changed` paths (files or folders) changed: one `git status` limited to
/// them, its answer replacing what `last` said about them. In a large
/// repository that is ~15 ms instead of ~200 ms, most of which `status` spends
/// looking for untracked files everywhere.
///
/// `None` when only a full status is right: a rename involves one of the
/// paths (git pairs a rename's two sides only when it sees both).
pub fn status_patch(
    root: &Path,
    last: &[Change],
    changed: &[String],
) -> Result<Option<Vec<Change>>> {
    let touched = |path: &str| changed.iter().any(|p| is_at_or_under(path, p));
    if last.iter().any(|c| {
        c.old_path
            .as_deref()
            .is_some_and(|old| touched(old) || touched(&c.path))
    }) {
        return Ok(None);
    }
    let specs: Vec<String> = changed.iter().map(|p| format!(":(literal){p}")).collect();
    let mut args = vec![
        "status",
        "--porcelain=v2",
        "-z",
        "--untracked-files=all",
        "--",
    ];
    args.extend(specs.iter().map(String::as_str));
    let mut fresh = parse_status_v2(&gitcli::run(root, &args)?);
    if fresh.iter().any(|c| c.old_path.is_some()) {
        return Ok(None);
    }
    mark_generated(root, &mut fresh);
    fill_mtime(root, &mut fresh);
    let mut changes: Vec<Change> = last.iter().filter(|c| !touched(&c.path)).cloned().collect();
    changes.extend(fresh);
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Some(changes))
}

/// Whether `path` is `dir` or inside it (both root-relative).
fn is_at_or_under(path: &str, dir: &str) -> bool {
    path.strip_prefix(dir)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Past this many changed files `generated` is not looked up: 300,000 paths
/// take `check-attr` about a second, a few hundred a few milliseconds.
const MAX_ATTR_PATHS: usize = 20_000;

/// Past this many changed files `mtime_ms` is not looked up, keeping huge
/// bulk-change statuses fast.
const MAX_MTIME_PATHS: usize = 10_000;

/// Fill in `mtime_ms` from each working-tree file's metadata so the Changes
/// view can sort by most recently modified. Best effort: deleted files and
/// lists past [`MAX_MTIME_PATHS`] stay `None`.
fn fill_mtime(root: &Path, changes: &mut [Change]) {
    if changes.is_empty() || changes.len() > MAX_MTIME_PATHS {
        return;
    }
    for c in changes.iter_mut() {
        if c.kind == ChangeKind::Deleted {
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(root.join(&c.path)) else {
            continue;
        };
        if let Ok(modified) = meta.modified()
            && let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH)
        {
            c.mtime_ms = Some(dur.as_millis() as u64);
        }
    }
}

/// Fill in `generated` from `.gitattributes`, with one `git check-attr` for
/// all changed paths. Best effort: on failure, or past [`MAX_ATTR_PATHS`],
/// the flags stay unknown and the UI goes by file names.
fn mark_generated(root: &Path, changes: &mut [Change]) {
    if changes.is_empty() || changes.len() > MAX_ATTR_PATHS {
        return;
    }
    let mut input = Vec::new();
    for c in changes.iter() {
        input.extend_from_slice(c.path.as_bytes());
        input.push(0);
    }
    let Ok(out) = gitcli::run_with_input(
        root,
        &["check-attr", "-z", "--stdin", "linguist-generated"],
        input,
    ) else {
        return;
    };
    let attrs = parse_check_attr(&out);
    // check-attr answers in input order, and the input is `changes` in order
    for c in changes.iter_mut() {
        c.generated = attrs.get(c.path.as_str()).copied().flatten();
    }
}

/// `check-attr -z` output: `<path>\0<attribute>\0<value>\0` per path.
/// "set" and "true" are generated, "unset" and "false" are explicitly not.
fn parse_check_attr(out: &[u8]) -> std::collections::HashMap<&str, Option<bool>> {
    let fields: Vec<&[u8]> = out.split(|b| *b == 0).collect();
    fields
        .as_chunks::<3>()
        .0
        .iter()
        .filter_map(|f| {
            let path = std::str::from_utf8(f[0]).ok()?;
            let value = match f[2] {
                b"set" | b"true" => Some(true),
                b"unset" | b"false" => Some(false),
                _ => None,
            };
            Some((path, value))
        })
        .collect()
}

/// Both sides of one file: HEAD blob (via gix, no process spawn) and the working-tree file.
pub fn diff(
    repo: &gix::Repository,
    root: &Path,
    rel: &str,
    old_rel: Option<&str>,
) -> Result<FileDiff> {
    let old_lookup = paths::normalize_rel(root, old_rel.unwrap_or(rel))?;
    let old = head_file(repo, &old_lookup)?;
    Ok(FileDiff::new(
        rel.to_string(),
        old_rel.map(str::to_string),
        old,
        worktree_file(root, rel)?,
    ))
}

/// The working tree's file at `rel`; `None` when there is no file there.
/// Symlinks are read as their target path (matching git's 120000 link blob)
/// rather than following them outside or across the worktree.
pub fn worktree_file(root: &Path, rel: &str) -> Result<Option<FileContent>> {
    let joined = paths::join(root, rel)?;
    if let Ok(meta) = std::fs::symlink_metadata(&joined)
        && meta.file_type().is_symlink()
    {
        // Confirm the symlink's parent resides inside `root` before reading its target
        let _ = paths::resolve_entry(root, rel)?;
        let target = std::fs::read_link(&joined)?;
        let content = target.to_string_lossy().into_owned();
        let size = content.len() as u64;
        return Ok(Some(FileContent::Text {
            content,
            size,
            lossy: false,
            symlink: true,
        }));
    }
    Ok(match paths::resolve(root, rel)? {
        Some(p) if p.is_file() => Some(read_path(&p)?),
        _ => None,
    })
}

fn head_file(repo: &gix::Repository, rel: &str) -> Result<Option<FileContent>> {
    let Ok(commit) = repo.head_commit() else {
        return Ok(None); // unborn HEAD: everything is new
    };
    let tree = commit.tree().map_err(Error::git)?;
    let Some(entry) = tree.lookup_entry_by_path(rel).map_err(Error::git)? else {
        return Ok(None);
    };
    if !(entry.mode().is_blob() || entry.mode().is_link()) {
        return Ok(None);
    }
    Ok(Some(crate::read_blob_content(repo, entry.id().detach())?))
}

fn parse_status_v2(out: &[u8]) -> Vec<Change> {
    let mut changes = Vec::new();
    let mut records = out.split(|b| *b == 0).peekable();
    while let Some(rec) = records.next() {
        if rec.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        let mut chars = line.chars();
        match chars.next() {
            Some('1') => {
                // 1 XY sub mH mI mW hH hI <path>
                let parts: Vec<&str> = line.splitn(9, ' ').collect();
                if parts.len() == 9 {
                    changes.push(ordinary(&parts, parts[8], None));
                }
            }
            Some('2') => {
                // 2 XY sub mH mI mW hH hI Xscore <path>\0<origPath>
                let parts: Vec<&str> = line.splitn(10, ' ').collect();
                let orig = records
                    .next()
                    .map(|o| String::from_utf8_lossy(o).into_owned());
                if parts.len() == 10 {
                    changes.push(ordinary(&parts, parts[9], orig));
                }
            }
            Some('u') => {
                // u XY sub m1 m2 m3 mW h1 h2 h3 <path>
                let parts: Vec<&str> = line.splitn(11, ' ').collect();
                if parts.len() == 11 {
                    changes.push(Change {
                        path: parts[10].to_string(),
                        old_path: None,
                        kind: ChangeKind::Conflicted,
                        staged: Some(ChangeKind::Conflicted),
                        unstaged: Some(ChangeKind::Conflicted),
                        head_oid: None,
                        index_oid: None,
                        generated: None,
                        mtime_ms: None,
                    });
                }
            }
            Some('?') => {
                if let Some(path) = line.strip_prefix("? ") {
                    changes.push(Change {
                        path: path.to_string(),
                        old_path: None,
                        kind: ChangeKind::Untracked,
                        staged: None,
                        unstaged: Some(ChangeKind::Untracked),
                        head_oid: None,
                        index_oid: None,
                        generated: None,
                        mtime_ms: None,
                    });
                }
            }
            _ => {} // headers ('#') and ignored ('!')
        }
    }
    changes
}

/// An ordinary or renamed entry: `parts` are its space-separated fields,
/// `XY sub mH mI mW hH hI` from index 1.
fn ordinary(parts: &[&str], path: &str, old_path: Option<String>) -> Change {
    let mut it = parts[1].chars();
    let x = it.next().unwrap_or('.');
    let y = it.next().unwrap_or('.');
    let has = |c: char| x == c || y == c;
    let kind = if x == 'R' {
        ChangeKind::Renamed
    } else if x == 'C' {
        ChangeKind::Copied
    } else if has('A') {
        ChangeKind::Added
    } else if has('D') {
        ChangeKind::Deleted
    } else if has('T') {
        ChangeKind::TypeChanged
    } else {
        ChangeKind::Modified
    };
    Change {
        path: path.to_string(),
        old_path,
        kind,
        staged: side_kind(x),
        unstaged: side_kind(y),
        head_oid: blob_oid(parts[3], parts[6]),
        index_oid: blob_oid(parts[4], parts[7]),
        generated: None,
        mtime_ms: None,
    }
}

/// One side's status letter (`X` staged, `Y` unstaged) as a kind; `.` is none.
fn side_kind(letter: char) -> Option<ChangeKind> {
    Some(match letter {
        'A' => ChangeKind::Added,
        'D' => ChangeKind::Deleted,
        'R' => ChangeKind::Renamed,
        'C' => ChangeKind::Copied,
        'T' => ChangeKind::TypeChanged,
        'U' => ChangeKind::Conflicted,
        '.' => return None,
        _ => ChangeKind::Modified,
    })
}

/// A status entry's object id when it names a blob: not the zero id (no
/// file there) nor a submodule's commit (mode 160000).
fn blob_oid(mode: &str, oid: &str) -> Option<String> {
    (mode != "160000" && oid.bytes().any(|b| b != b'0')).then(|| oid.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_v2_records() {
        let raw = b"1 .M N... 100644 100644 100644 aaa bbb src/main.rs\0\
1 A. N... 000000 100644 100644 0000000000000000000000000000000000000000 ccc new file.rs\0\
2 R. N... 100644 100644 100644 ddd ddd R100 b.rs\0a.rs\0\
u UU N... 100644 100644 100644 100644 e f g conflict.rs\0\
? untracked dir/x.txt\0";
        let c = parse_status_v2(raw);
        assert_eq!(c.len(), 5);
        assert_eq!(c[0].kind, ChangeKind::Modified);
        assert_eq!(c[0].staged, None);
        assert_eq!(c[0].unstaged, Some(ChangeKind::Modified));
        assert_eq!(c[0].head_oid.as_deref(), Some("aaa"));
        assert_eq!(c[0].index_oid.as_deref(), Some("bbb"));
        assert_eq!(c[1].staged, Some(ChangeKind::Added));
        assert_eq!(c[1].head_oid, None);
        assert_eq!(c[1].index_oid.as_deref(), Some("ccc"));
        assert_eq!(c[1].path, "new file.rs");
        assert_eq!(c[1].kind, ChangeKind::Added);
        assert_eq!(c[2].kind, ChangeKind::Renamed);
        assert_eq!(c[2].old_path.as_deref(), Some("a.rs"));
        assert_eq!(c[3].kind, ChangeKind::Conflicted);
        assert_eq!(c[4].path, "untracked dir/x.txt");
    }

    #[test]
    fn parses_check_attr() {
        let raw = b"a.pb.go\0linguist-generated\0set\0b.js\0linguist-generated\0unspecified\0\
dist/x.js\0linguist-generated\0false\0c.ts\0linguist-generated\0true\0";
        let a = parse_check_attr(raw);
        assert_eq!(a["a.pb.go"], Some(true));
        assert_eq!(a["b.js"], None);
        assert_eq!(a["dist/x.js"], Some(false));
        assert_eq!(a["c.ts"], Some(true));
    }

    #[test]
    fn status_reads_linguist_generated() {
        let root = std::env::temp_dir().join(format!("alder-attr-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let root = root.as_path();
        let ok = std::process::Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success();
        assert!(ok);
        std::fs::write(
            root.join(".gitattributes"),
            "gen/** linguist-generated\nkeep.min.js -linguist-generated\n",
        )
        .unwrap();
        std::fs::create_dir(root.join("gen")).unwrap();
        std::fs::write(root.join("gen/api.ts"), "x").unwrap();
        std::fs::write(root.join("keep.min.js"), "x").unwrap();
        std::fs::write(root.join("main.rs"), "x").unwrap();
        let changes = status(root).unwrap();
        let flag = |p: &str| changes.iter().find(|c| c.path == p).unwrap().generated;
        assert_eq!(flag("gen/api.ts"), Some(true));
        assert_eq!(flag("keep.min.js"), Some(false));
        assert_eq!(flag("main.rs"), None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn status_patch_matches_a_full_status() {
        use std::fs;
        let root = std::env::temp_dir().join(format!("alder-status-patch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root = root.as_path();
        let git = |args: &[&str]| {
            let ok = std::process::Command::new("git")
                .arg("-C")
                .arg(root)
                .args(["-c", "user.name=t", "-c", "user.email=t@t"])
                .args(args)
                .status()
                .unwrap()
                .success();
            assert!(ok, "git {args:?}");
        };
        let w = |p: &str, text: &str| {
            let f = root.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, text).unwrap();
        };
        git(&["init", "-q"]);
        w(".gitattributes", "gen/** linguist-generated\n");
        for p in ["a.rs", "src/lib.rs", "src/old.rs", "gone/x.rs", "gone/y.rs"] {
            w(p, "1\n");
        }
        git(&["add", "."]);
        git(&["commit", "-qm", "start"]);
        w("b.rs", "untracked");
        let mut last = status(root).unwrap();
        let summary = |c: &[Change]| -> Vec<String> {
            c.iter()
                .map(|c| {
                    format!(
                        "{} {:?} {:?} {:?} {:?} {:?} {:?} {:?}",
                        c.path,
                        c.old_path,
                        c.kind,
                        c.staged,
                        c.unstaged,
                        c.head_oid,
                        c.index_oid,
                        c.generated
                    )
                })
                .collect()
        };
        let mut check = |changed: &[&str]| {
            let changed: Vec<String> = changed.iter().map(|s| s.to_string()).collect();
            let patched = status_patch(root, &last, &changed)
                .unwrap()
                .expect("patchable");
            assert_eq!(
                summary(&patched),
                summary(&status(root).unwrap()),
                "after {changed:?}"
            );
            last = patched;
        };
        w("a.rs", "2\n");
        check(&["a.rs"]);
        w("gen/api.ts", "x");
        w("gen/more/b.ts", "x");
        check(&["gen"]);
        fs::remove_dir_all(root.join("gone")).unwrap();
        check(&["gone"]);
        w("a.rs", "1\n"); // back as committed: no longer changed
        check(&["a.rs"]);
        fs::remove_file(root.join("b.rs")).unwrap();
        check(&["b.rs"]);
        // a staged rename: patching cannot see both sides, so it asks for a full status
        git(&["mv", "src/old.rs", "src/new.rs"]);
        last = status(root).unwrap();
        w("src/new.rs", "edited\n");
        assert!(
            status_patch(root, &last, &["src/new.rs".to_string()])
                .unwrap()
                .is_none()
        );
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn worktree_file_marks_symlinks_read_only() {
        let dir = std::env::temp_dir().join(format!("alder-wt-symlink-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        std::fs::write(root.join("real.txt"), "secret content\n").unwrap();
        std::os::unix::fs::symlink("real.txt", root.join("link.txt")).unwrap();

        let got = worktree_file(&root, "link.txt").unwrap().unwrap();
        match got {
            FileContent::Text {
                content,
                symlink,
                lossy,
                ..
            } => {
                assert_eq!(content, "real.txt");
                assert!(symlink, "symlink diff side must be flagged read-only");
                assert!(!lossy);
            }
            other => panic!("expected Text for symlink, got {other:?}"),
        }
        let regular = worktree_file(&root, "real.txt").unwrap().unwrap();
        assert!(matches!(regular, FileContent::Text { symlink: false, .. }));
        let _ = std::fs::remove_dir_all(&root);
    }
}

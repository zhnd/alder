//! Line blame (`git blame --porcelain`), merged into ranges.
//! Supports working-tree and historical revisions, `previous` parent pointers
//! for iterative "Annotate Previous Revision" stepping, and `.git-blame-ignore-revs`.

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

use serde::Serialize;

use super::check_ref;
use crate::{Error, Result, fs, gitcli, paths};

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct BlameCommit {
    pub author: String,
    pub time: i64,
    pub summary: String,
    /// Path of the file at this commit (may differ from the current path after a rename).
    pub filename: String,
    /// Parent commit SHA reported by `git blame --porcelain`'s `previous` header
    /// (for "Annotate Previous Revision"), `None` when the file was created here.
    pub prev_sha: Option<String>,
    /// File path in `prev_sha` (follows renames backwards).
    pub prev_filename: Option<String>,
    /// All zeros: not committed yet.
    pub uncommitted: bool,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Blame {
    pub commits: HashMap<String, BlameCommit>,
    /// `[start_line (1-based), line_count, sha]`, covering the file in order.
    pub ranges: Vec<(u32, u32, String)>,
    /// Whether the repository has a `.git-blame-ignore-revs` file at its root.
    pub has_ignore_revs: bool,
}

/// Blame of the working-tree file (when `revision` is `None`) or at a specific
/// commit / ref (when `revision` is `Some`).
pub fn blame(
    root: &Path,
    path: &str,
    revision: Option<&str>,
    ignore_whitespace: bool,
    ignore_revs: bool,
) -> Result<Blame> {
    let clean = paths::normalize_rel(root, path)?;
    if revision.is_none() {
        let abs = paths::resolve_existing(root, &clean)?;
        let meta = std::fs::metadata(&abs)?;
        if !meta.is_file() {
            return Err(Error::BadRequest(format!("not a file: {clean}")));
        }
        if meta.len() > fs::MAX_TEXT_BYTES {
            return Err(Error::BadRequest(format!(
                "file is too large to blame: {} bytes (limit {})",
                meta.len(),
                fs::MAX_TEXT_BYTES
            )));
        }
        let mut head = [0u8; 8 * 1024];
        let n = std::fs::File::open(&abs)?.read(&mut head)?;
        if head[..n].contains(&0) {
            return Err(Error::BadRequest(format!(
                "binary file cannot be blamed: {clean}"
            )));
        }
    }

    // Confine `.git-blame-ignore-revs` strictly inside `root` (never follow a symlink escaping the worktree).
    let has_ignore_revs = paths::resolve(root, ".git-blame-ignore-revs")
        .ok()
        .flatten()
        .is_some_and(|p| p.is_file());

    let run_blame = |use_ignore_file: bool| -> Result<String> {
        let mut args: Vec<&str> = vec!["blame", "--porcelain"];
        if ignore_whitespace {
            args.push("-w");
        }
        if use_ignore_file {
            args.push("--ignore-revs-file=.git-blame-ignore-revs");
        } else {
            // Explicitly clear git's `blame.ignoreRevsFile` config when ignore-revs is disabled
            args.push("--ignore-revs-file=");
        }
        if let Some(rev) = revision {
            args.push(check_ref(rev)?);
        }
        args.push("--");
        args.push(&clean);
        gitcli::run_string(root, &args)
    };

    let out = if has_ignore_revs && ignore_revs {
        // Fall back cleanly if `.git-blame-ignore-revs` contains malformed lines so blame never breaks globally
        match run_blame(true) {
            Ok(s) => s,
            Err(_) => run_blame(false)?,
        }
    } else {
        run_blame(false)?
    };
    let mut parsed = parse_blame(&out);
    parsed.has_ignore_revs = has_ignore_revs;
    Ok(parsed)
}

fn empty_commit() -> BlameCommit {
    BlameCommit {
        author: String::new(),
        time: 0,
        summary: String::new(),
        filename: String::new(),
        prev_sha: None,
        prev_filename: None,
        uncommitted: false,
    }
}

fn parse_blame(out: &str) -> Blame {
    let mut commits: HashMap<String, BlameCommit> = HashMap::new();
    let mut ranges: Vec<(u32, u32, String)> = Vec::new();
    let mut current: Option<(String, u32)> = None; // sha, final line
    let mut pending = empty_commit();

    for line in out.lines() {
        if let Some(_content) = line.strip_prefix('\t') {
            if let Some((sha, ln)) = current.take() {
                if !commits.contains_key(&sha) {
                    let uncommitted = sha.bytes().all(|b| b == b'0');
                    commits.insert(
                        sha.clone(),
                        BlameCommit {
                            uncommitted,
                            ..std::mem::replace(&mut pending, empty_commit())
                        },
                    );
                } else {
                    pending = empty_commit();
                }
                match ranges.last_mut() {
                    Some((start, count, s)) if *s == sha && *start + *count == ln => *count += 1,
                    _ => ranges.push((ln, 1, sha)),
                }
            }
            continue;
        }
        let mut parts = line.split(' ');
        let first = parts.next().unwrap_or("");
        if (first.len() == 40 || first.len() == 64) && first.bytes().all(|b| b.is_ascii_hexdigit())
        {
            let _orig = parts.next();
            let fin: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            current = Some((first.to_string(), fin));
        } else if let Some(v) = line.strip_prefix("author ") {
            pending.author = v.to_string();
        } else if let Some(v) = line.strip_prefix("author-time ") {
            pending.time = v.parse().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("summary ") {
            pending.summary = v.to_string();
        } else if let Some(v) = line.strip_prefix("filename ") {
            pending.filename = v.to_string();
        } else if let Some(v) = line.strip_prefix("previous ")
            && let Some((prev_sha, prev_file)) = v.split_once(' ')
            && (prev_sha.len() == 40 || prev_sha.len() == 64)
            && prev_sha.bytes().all(|b| b.is_ascii_hexdigit())
        {
            pending.prev_sha = Some(prev_sha.to_string());
            pending.prev_filename = Some(prev_file.to_string());
        }
    }
    Blame {
        commits,
        ranges,
        has_ignore_revs: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn merges_blame_ranges_and_parses_previous() {
        let sha = "a".repeat(40);
        let other = "b".repeat(40);
        let prev = "c".repeat(40);
        let out = format!(
            "{sha} 1 1 2\nauthor Ann\nauthor-time 10\nsummary first\nfilename old/f\n\tline1\n{sha} 2 2\n\tline2\n{other} 3 3 1\nauthor Bob\nauthor-time 20\nsummary second\nprevious {prev} renamed/f\nfilename f\n\tline3\n"
        );
        let b = parse_blame(&out);
        assert_eq!(b.ranges, vec![(1, 2, sha.clone()), (3, 1, other.clone())]);
        assert_eq!(b.commits[&sha].author, "Ann");
        assert_eq!(b.commits[&sha].filename, "old/f");
        assert_eq!(b.commits[&sha].prev_sha, None);
        assert_eq!(b.commits[&other].summary, "second");
        assert_eq!(b.commits[&other].filename, "f");
        assert_eq!(b.commits[&other].prev_sha.as_deref(), Some(prev.as_str()));
        assert_eq!(
            b.commits[&other].prev_filename.as_deref(),
            Some("renamed/f")
        );
    }

    #[test]
    fn blame_rejects_binary_files() {
        let dir = std::env::temp_dir().join(format!("alder-blame-bin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        std::fs::write(root.join("bin.dat"), b"abc\0def").unwrap();
        assert!(matches!(
            blame(&root, "bin.dat", None, true, true),
            Err(Error::BadRequest(_))
        ));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn blame_supports_previous_revision_and_ignore_revs_file() {
        let dir = std::env::temp_dir().join(format!("alder-blame-rev-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        let git = |args: &[&str]| -> String {
            let out = Command::new("git")
                .args([
                    "-c",
                    "user.name=Dev",
                    "-c",
                    "user.email=dev@example.com",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .current_dir(&root)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "git {args:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };

        git(&["init", "-q", "-b", "main"]);
        std::fs::write(root.join("code.rs"), "fn alpha() {}\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "initial logic"]);
        let c1 = git(&["rev-parse", "HEAD"]);

        std::fs::write(root.join("code.rs"), "fn alpha_renamed() {}\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "style refactor"]);
        let c2 = git(&["rev-parse", "HEAD"]);

        // Blaming current file points to c2 with prev_sha == c1
        let cur = blame(&root, "code.rs", None, true, true).unwrap();
        assert!(!cur.has_ignore_revs);
        assert_eq!(cur.ranges[0].2, c2);
        assert_eq!(cur.commits[&c2].prev_sha.as_deref(), Some(c1.as_str()));

        // Blaming at previous revision points to c1
        let prev = blame(&root, "code.rs", Some(&c1), true, true).unwrap();
        assert_eq!(prev.ranges[0].2, c1);
        assert_eq!(prev.commits[&c1].prev_sha, None);

        // Adding .git-blame-ignore-revs skips c2 when ignore_revs is enabled
        std::fs::write(root.join(".git-blame-ignore-revs"), format!("{c2}\n")).unwrap();
        let ignored = blame(&root, "code.rs", None, true, true).unwrap();
        assert!(ignored.has_ignore_revs);
        assert_eq!(ignored.ranges[0].2, c1);

        let raw = blame(&root, "code.rs", None, true, false).unwrap();
        assert!(raw.has_ignore_revs);
        assert_eq!(raw.ranges[0].2, c2);

        let _ = std::fs::remove_dir_all(&root);
    }
}

//! Line blame (`git blame --porcelain`), merged into ranges.

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

use serde::Serialize;

use crate::{Error, Result, fs, gitcli, paths};

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct BlameCommit {
    pub author: String,
    pub time: i64,
    pub summary: String,
    /// Path of the file at this commit (may differ from the current path after a rename).
    pub filename: String,
    /// All zeros: not committed yet.
    pub uncommitted: bool,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Blame {
    pub commits: HashMap<String, BlameCommit>,
    /// `[start_line (1-based), line_count, sha]`, covering the file in order.
    pub ranges: Vec<(u32, u32, String)>,
}

/// Blame of the working-tree file (uncommitted lines included).
pub fn blame(root: &Path, path: &str) -> Result<Blame> {
    let clean = paths::normalize_rel(root, path)?;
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
    let out = gitcli::run_string(root, &["blame", "--porcelain", "-w", "--", &clean])?;
    Ok(parse_blame(&out))
}

fn parse_blame(out: &str) -> Blame {
    let mut commits: HashMap<String, BlameCommit> = HashMap::new();
    let mut ranges: Vec<(u32, u32, String)> = Vec::new();
    let mut current: Option<(String, u32)> = None; // sha, final line
    let mut pending = BlameCommit {
        author: String::new(),
        time: 0,
        summary: String::new(),
        filename: String::new(),
        uncommitted: false,
    };

    for line in out.lines() {
        if let Some(_content) = line.strip_prefix('\t') {
            if let Some((sha, ln)) = current.take() {
                if !commits.contains_key(&sha) {
                    let uncommitted = sha.bytes().all(|b| b == b'0');
                    commits.insert(
                        sha.clone(),
                        BlameCommit {
                            uncommitted,
                            ..std::mem::replace(
                                &mut pending,
                                BlameCommit {
                                    author: String::new(),
                                    time: 0,
                                    summary: String::new(),
                                    filename: String::new(),
                                    uncommitted: false,
                                },
                            )
                        },
                    );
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
        if first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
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
        }
    }
    Blame { commits, ranges }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_blame_ranges() {
        let sha = "a".repeat(40);
        let other = "b".repeat(40);
        let out = format!(
            "{sha} 1 1 2\nauthor Ann\nauthor-time 10\nsummary first\nfilename old/f\n\tline1\n{sha} 2 2\n\tline2\n{other} 3 3 1\nauthor Bob\nauthor-time 20\nsummary second\nfilename f\n\tline3\n"
        );
        let b = parse_blame(&out);
        assert_eq!(b.ranges, vec![(1, 2, sha.clone()), (3, 1, other.clone())]);
        assert_eq!(b.commits[&sha].author, "Ann");
        assert_eq!(b.commits[&sha].filename, "old/f");
        assert_eq!(b.commits[&other].summary, "second");
        assert_eq!(b.commits[&other].filename, "f");
    }

    #[test]
    fn blame_rejects_binary_files() {
        let dir = std::env::temp_dir().join(format!("alder-blame-bin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        std::fs::write(root.join("bin.dat"), b"abc\0def").unwrap();
        assert!(matches!(blame(&root, "bin.dat"), Err(Error::BadRequest(_))));
        let _ = std::fs::remove_dir_all(&root);
    }
}

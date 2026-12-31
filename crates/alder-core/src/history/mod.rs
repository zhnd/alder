//! Read-only git history: commit log (for the graph), commit details and
//! patch, compare with a base, file history (follows renames), repository
//! views (branches, tags, stashes, contributors) and line blame. All via the
//! `git` binary, with field / record separators (\x1f / \x1e) that never
//! occur in git output fields, so commit messages cannot break parsing.

mod blame;
mod commit;
mod compare;
mod file_history;
mod log;
mod refs;
mod repo;

pub use blame::*;
pub use commit::*;
pub use compare::*;
pub use file_history::*;
pub use log::*;
pub use refs::*;
pub use repo::*;

use serde::Serialize;

use crate::{Error, Result};

const FS: char = '\x1f';
const RS: char = '\x1e';

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum RefKind {
    /// The branch HEAD points at (`HEAD -> main`).
    Head,
    Branch,
    Remote,
    Tag,
    /// Detached `HEAD`.
    DetachedHead,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct RefLabel {
    pub name: String,
    pub kind: RefKind,
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CommitSummary {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Unix seconds (author date).
    pub time: i64,
    pub subject: String,
    pub refs: Vec<RefLabel>,
}

const SUMMARY_FMT: &str = "%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e";

fn check_sha(sha: &str) -> Result<&str> {
    if (4..=64).contains(&sha.len()) && sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(sha)
    } else {
        Err(Error::BadRequest(format!("invalid commit id: {sha}")))
    }
}

fn parse_summaries(out: &str) -> Vec<CommitSummary> {
    out.split(RS)
        .filter_map(|rec| {
            let rec = rec.trim_start_matches('\n');
            if rec.is_empty() {
                return None;
            }
            let f: Vec<&str> = rec.splitn(7, FS).collect();
            if f.len() < 7 {
                return None;
            }
            Some(CommitSummary {
                sha: f[0].to_string(),
                parents: f[1].split_whitespace().map(str::to_string).collect(),
                author: f[2].to_string(),
                email: f[3].to_string(),
                time: f[4].parse().unwrap_or(0),
                refs: parse_refs(f[5]),
                subject: f[6].to_string(),
            })
        })
        .collect()
}

/// `%D` with `--decorate=full`: "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1".
fn parse_refs(d: &str) -> Vec<RefLabel> {
    let mut out = Vec::new();
    for part in d.split(", ").map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(b) = part.strip_prefix("HEAD -> ") {
            out.push(RefLabel {
                name: b.trim_start_matches("refs/heads/").into(),
                kind: RefKind::Head,
            });
        } else if part == "HEAD" {
            out.push(RefLabel {
                name: "HEAD".into(),
                kind: RefKind::DetachedHead,
            });
        } else if let Some(t) = part.strip_prefix("tag: ") {
            out.push(RefLabel {
                name: t.trim_start_matches("refs/tags/").into(),
                kind: RefKind::Tag,
            });
        } else if let Some(b) = part.strip_prefix("refs/heads/") {
            out.push(RefLabel {
                name: b.into(),
                kind: RefKind::Branch,
            });
        } else if let Some(r) = part.strip_prefix("refs/remotes/") {
            if r.ends_with("/HEAD") {
                continue; // origin/HEAD is noise
            }
            out.push(RefLabel {
                name: r.into(),
                kind: RefKind::Remote,
            });
        } else {
            out.push(RefLabel {
                name: part.into(),
                kind: RefKind::Branch,
            });
        }
    }
    out
}

/// A ref name or commit id safe to pass to git (no options, no ranges, no negation).
fn check_ref(r: &str) -> Result<&str> {
    let ok = !r.is_empty()
        && !r.starts_with('-')
        && !r.starts_with('^')
        && !r.contains("..")
        && r.len() <= 256
        && r.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._/-~^@+".contains(c));
    if ok {
        Ok(r)
    } else {
        Err(Error::BadRequest(format!("invalid ref: {r}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_full_decorations() {
        let r = parse_refs(
            "HEAD -> refs/heads/main, refs/remotes/origin/main, refs/remotes/origin/HEAD, tag: refs/tags/v1.2",
        );
        let kinds: Vec<_> = r.iter().map(|x| (x.name.as_str(), x.kind)).collect();
        assert_eq!(
            kinds,
            vec![
                ("main", RefKind::Head),
                ("origin/main", RefKind::Remote),
                ("v1.2", RefKind::Tag)
            ]
        );
    }

    #[test]
    fn parses_summary_with_separators_in_subject() {
        let out = format!("abc{FS}p1 p2{FS}Ann{FS}a@b{FS}1700000000{FS}{FS}fix: a | b, c{RS}\n");
        let c = &parse_summaries(&out)[0];
        assert_eq!(c.parents, vec!["p1", "p2"]);
        assert_eq!(c.subject, "fix: a | b, c");
        assert!(c.refs.is_empty());
    }
}

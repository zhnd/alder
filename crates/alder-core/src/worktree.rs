//! Worktree discovery via `git worktree list --porcelain -z`.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::{Result, gitcli};

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Worktree {
    /// Canonical absolute path; this is the worktree's identity in the API.
    pub path: PathBuf,
    pub head: Option<String>,
    /// Short branch name (`main`, not `refs/heads/main`).
    pub branch: Option<String>,
    pub is_main: bool,
    pub bare: bool,
    pub detached: bool,
    pub locked: bool,
    pub prunable: bool,
}

impl Worktree {
    /// A plain folder (not in a git repository), as the one worktree of its project.
    pub fn folder(path: PathBuf) -> Self {
        Self {
            path,
            head: None,
            branch: None,
            is_main: true,
            bare: false,
            detached: false,
            locked: false,
            prunable: false,
        }
    }
}

/// Whether `path` is a bare git repository directory (`HEAD` + `objects/` + `refs/`).
fn is_bare_repo(path: &Path) -> bool {
    path.join("HEAD").is_file() && path.join("objects").is_dir() && path.join("refs").is_dir()
}

/// Whether `path` is inside a git repository: a `.git` (a folder, or a file
/// in a linked worktree or submodule) in it or in a folder above it, or a bare
/// git repository directory itself. A few `stat` calls, no process.
pub fn in_repository(path: &Path) -> bool {
    is_bare_repo(path) || path.ancestors().any(|dir| dir.join(".git").exists())
}

pub fn list(repo: &Path) -> Result<Vec<Worktree>> {
    let out = gitcli::run(repo, &["worktree", "list", "--porcelain", "-z"])?;
    Ok(parse(&out))
}

/// Resolve any path inside a repository to the canonical path of its main worktree.
pub fn main_root(any_path: &Path) -> Result<PathBuf> {
    let worktrees = list(any_path)?;
    let main = worktrees
        .into_iter()
        .next()
        .ok_or_else(|| crate::Error::Git("no worktrees reported".into()))?;
    Ok(main.path)
}

fn parse(out: &[u8]) -> Vec<Worktree> {
    let mut result = Vec::new();
    let mut cur: Option<Worktree> = None;
    // -z: each attribute line ends in NUL, each record ends in an extra NUL
    for field in out.split(|b| *b == 0) {
        let line = String::from_utf8_lossy(field);
        if line.is_empty() {
            result.extend(cur.take());
            continue;
        }
        let (key, val) = line.split_once(' ').unwrap_or((&line, ""));
        if key == "worktree" {
            result.extend(cur.take());
            let raw = PathBuf::from(val);
            cur = Some(Worktree {
                path: raw.canonicalize().unwrap_or(raw),
                head: None,
                branch: None,
                is_main: result.is_empty(),
                bare: false,
                detached: false,
                locked: false,
                prunable: false,
            });
            continue;
        }
        let Some(worktree) = cur.as_mut() else {
            continue;
        };
        match key {
            "HEAD" => worktree.head = Some(val.to_string()),
            "branch" => {
                worktree.branch = Some(val.strip_prefix("refs/heads/").unwrap_or(val).to_string())
            }
            "bare" => worktree.bare = true,
            "detached" => worktree.detached = true,
            "locked" => worktree.locked = true,
            "prunable" => worktree.prunable = true,
            _ => {}
        }
    }
    result.extend(cur);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_z() {
        let raw = b"worktree /nonexistent/main\0HEAD abc\0branch refs/heads/main\0\0\
worktree /nonexistent/feat\0HEAD def\0detached\0locked agent\0\0";
        let worktrees = parse(raw);
        assert_eq!(worktrees.len(), 2);
        assert!(worktrees[0].is_main);
        assert_eq!(worktrees[0].branch.as_deref(), Some("main"));
        assert!(!worktrees[1].is_main);
        assert!(worktrees[1].detached && worktrees[1].locked);
    }
}

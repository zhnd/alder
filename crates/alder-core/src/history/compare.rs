//! The worktree (or its branch) against a base, counted from where they forked.

use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli};

const ZERO_OID: &str = "0000000000000000000000000000000000000000";

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Compare {
    /// The ref compared against (e.g. origin/master).
    pub base: String,
    /// Where this branch forked from `base`: the diff starts here.
    pub merge_base: String,
    /// Commits on HEAD not on base / on base not on HEAD.
    pub ahead: u64,
    pub behind: u64,
    /// `merge_base..HEAD`, newest first (capped).
    pub commits: Vec<CommitSummary>,
    pub commits_truncated: bool,
    /// Changed files. With `with_uncommitted`, a `new_oid` of all zeros means
    /// "read the new side from the working tree".
    pub files: Vec<CommitFile>,
    pub with_uncommitted: bool,
}

/// What this branch (and, optionally, its uncommitted work) changed since it
/// forked from `base`: the review question for an agent's worktree.
pub fn compare(root: &Path, base: &str, with_uncommitted: bool) -> Result<Compare> {
    let base = check_ref(base)?;
    let merge_base = gitcli::run_string(root, &["merge-base", base, "HEAD"])
        .map_err(|_| Error::BadRequest(format!("{base} has no common history with HEAD")))?;
    let counts = gitcli::run_string(
        root,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{base}...HEAD"),
        ],
    )?;
    let mut n = counts
        .split_whitespace()
        .map(|x| x.parse::<u64>().unwrap_or(0));
    let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));

    const MAX_COMMITS: usize = 300;
    let fmt = format!("--format={SUMMARY_FMT}");
    let range = format!("{merge_base}..HEAD");
    let max = format!("--max-count={}", MAX_COMMITS + 1);
    let mut commits = parse_summaries(&gitcli::run_string(
        root,
        &[
            "log",
            "--topo-order",
            "--decorate=full",
            &max,
            &fmt,
            &range,
            "--",
        ],
    )?);
    let commits_truncated = commits.len() > MAX_COMMITS;
    commits.truncate(MAX_COMMITS);

    let mut files = if with_uncommitted {
        // merge-base vs the working tree (tracked files), plus untracked ones
        let raw = gitcli::run(
            root,
            &[
                "diff",
                "--raw",
                "-z",
                "-M",
                "--no-abbrev",
                &merge_base,
                "--",
            ],
        )?;
        let nums = gitcli::run(root, &["diff", "--numstat", "-z", "-M", &merge_base, "--"])?;
        let mut files = parse_raw_numstat(&raw, &nums);
        let untracked = gitcli::run(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
        for p in untracked.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            files.push(CommitFile {
                path: String::from_utf8_lossy(p).into_owned(),
                old_path: None,
                status: "A".into(),
                additions: None,
                deletions: None,
                binary: false,
                old_oid: ZERO_OID.into(),
                new_oid: ZERO_OID.into(),
            });
        }
        files
    } else {
        changed_files(root, Some(&merge_base), "HEAD")?
    };
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Compare {
        base: base.to_string(),
        merge_base,
        ahead,
        behind,
        commits,
        commits_truncated,
        files,
        with_uncommitted,
    })
}

/// The branch to compare against by default: origin/HEAD, else main/master.
pub fn default_base(root: &Path) -> Option<String> {
    if let Ok(s) = gitcli::run_string(
        root,
        &["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
    ) && !s.is_empty()
    {
        return Some(s);
    }
    ["origin/main", "origin/master", "main", "master"]
        .into_iter()
        .find(|r| gitcli::run(root, &["rev-parse", "--verify", "-q", r]).is_ok())
        .map(str::to_string)
}

/// Where HEAD forked from a base, and which commits are its own: what the
/// commit graph needs to set a branch's own commits apart (Tower's "Fork
/// Point"). Light next to `compare`: no diff, only commit ids.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ForkPoint {
    pub base: String,
    /// `git merge-base base HEAD`.
    pub merge_base: String,
    /// Commits on HEAD not on base / on base not on HEAD.
    pub ahead: u64,
    pub behind: u64,
    /// Ids of `merge_base..HEAD` (capped at `MAX_OWN`); `own_truncated` when there are more.
    pub own: Vec<String>,
    pub own_truncated: bool,
}

const MAX_OWN: usize = 2000;

pub fn fork_point(root: &Path, base: &str) -> Result<ForkPoint> {
    let base = check_ref(base)?;
    let merge_base = gitcli::run_string(root, &["merge-base", base, "HEAD"])
        .map_err(|_| Error::BadRequest(format!("{base} has no common history with HEAD")))?;
    let counts = gitcli::run_string(
        root,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{base}...HEAD"),
        ],
    )?;
    let mut n = counts
        .split_whitespace()
        .map(|x| x.parse::<u64>().unwrap_or(0));
    let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
    let max = format!("--max-count={}", MAX_OWN + 1);
    let range = format!("{merge_base}..HEAD");
    let mut own: Vec<String> = gitcli::run_string(root, &["rev-list", &max, &range, "--"])?
        .lines()
        .map(str::to_string)
        .collect();
    let own_truncated = own.len() > MAX_OWN;
    own.truncate(MAX_OWN);
    Ok(ForkPoint {
        base: base.to_string(),
        merge_base,
        ahead,
        behind,
        own,
        own_truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn git(root: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    fn fork_point_lists_the_branch_own_commits() {
        let root = std::env::temp_dir().join(format!("alder-fork-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "a\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        let fork = git(&root, &["rev-parse", "HEAD"]);
        git(&root, &["checkout", "-qb", "agent"]);
        for i in 0..2 {
            fs::write(root.join("a.txt"), format!("a{i}\n")).unwrap();
            git(&root, &["commit", "-qam", &format!("agent {i}")]);
        }
        let tip = git(&root, &["rev-parse", "HEAD"]);
        git(&root, &["checkout", "-q", "main"]);
        fs::write(root.join("b.txt"), "b\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "main moves on"]);
        git(&root, &["checkout", "-q", "agent"]);

        let f = fork_point(&root, "main").unwrap();
        assert_eq!(f.merge_base, fork);
        assert_eq!((f.ahead, f.behind), (2, 1));
        assert_eq!(f.own.len(), 2);
        assert_eq!(f.own[0], tip);
        assert!(!f.own_truncated);
        assert!(fork_point(&root, "--bad").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}

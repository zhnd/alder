//! The worktree (or its branch) against a base, counted from where they forked.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli};

const ZERO_OID: &str = "0000000000000000000000000000000000000000";

/// How two refs are compared:
/// - `MergeBase`: PR-style three-dot (`merge-base..target`), showing only what `target` changed since forking from `base`.
/// - `Direct`: exact two-dot tree diff (`base..target`), showing every difference between the two trees.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, serde::Deserialize, serde::Serialize, ts_rs::TS,
)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum CompareMode {
    #[default]
    MergeBase,
    Direct,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Compare {
    /// The ref compared against (e.g. origin/master).
    pub base: String,
    /// The target ref being compared (defaults to `"HEAD"`).
    pub target: String,
    /// Comparison mode used to produce `files`.
    pub mode: CompareMode,
    /// Where `target` forked from `base` (empty when comparing unrelated histories in `Direct` mode).
    pub merge_base: String,
    /// Commits on target not on base / on base not on target.
    pub ahead: u64,
    pub behind: u64,
    /// `merge_base..target` (or `base..target` in `Direct` mode), newest first (capped).
    pub commits: Vec<CommitSummary>,
    pub commits_truncated: bool,
    /// Changed files. With `with_uncommitted`, a `new_oid` of all zeros means
    /// "read the new side from the working tree".
    pub files: Vec<CommitFile>,
    pub with_uncommitted: bool,
}

/// Compare `base` against `target` (default `HEAD`, optionally including uncommitted work).
pub fn compare(
    root: &Path,
    base: &str,
    target: Option<&str>,
    with_uncommitted: bool,
    mode: CompareMode,
) -> Result<Compare> {
    let base = check_ref(base)?;
    let target_ref = match target.map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => check_ref(t)?,
        None => "HEAD",
    };
    let with_uncommitted = with_uncommitted && target_ref == "HEAD";
    let merge_base = match gitcli::run_string(root, &["merge-base", base, target_ref]) {
        Ok(mb) => mb,
        Err(_) if mode == CompareMode::Direct => String::new(),
        Err(_) => {
            return Err(Error::BadRequest(format!(
                "{base} has no common history with {target_ref}"
            )));
        }
    };
    let counts = gitcli::run_string(
        root,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{base}...{target_ref}"),
        ],
    )?;
    let mut n = counts
        .split_whitespace()
        .map(|x| x.parse::<u64>().unwrap_or(0));
    let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));

    const MAX_COMMITS: usize = 300;
    let fmt = format!("--format={SUMMARY_FMT}");
    let range_from = if mode == CompareMode::Direct || merge_base.is_empty() {
        base
    } else {
        &merge_base
    };
    let range = format!("{range_from}..{target_ref}");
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

    let diff_left = if mode == CompareMode::Direct {
        base
    } else {
        &merge_base
    };
    let mut files = if with_uncommitted {
        // diff_left vs the working tree (tracked files), plus untracked ones
        let combined = gitcli::run(
            root,
            &[
                "diff",
                "--raw",
                "--numstat",
                "-z",
                "-M",
                "--no-abbrev",
                diff_left,
                "--",
            ],
        )?;
        let mut files = parse_raw_numstat_combined(&combined);
        let mut by_path: HashMap<String, usize> = files
            .iter()
            .enumerate()
            .map(|(i, f)| (f.path.clone(), i))
            .collect();
        let untracked = gitcli::run(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
        for p in untracked.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            let path = String::from_utf8_lossy(p).into_owned();
            if let Some(&idx) = by_path.get(&path) {
                // Deleted in branch / staged deletion, then recreated untracked on disk:
                // merge into one Modified entry (old_oid from diff_left, new_oid = ZERO_OID -> worktree).
                files[idx].status = "M".into();
                files[idx].new_oid = ZERO_OID.into();
                files[idx].additions = None;
                files[idx].deletions = None;
                files[idx].binary = false;
            } else {
                by_path.insert(path.clone(), files.len());
                files.push(CommitFile {
                    path,
                    old_path: None,
                    status: "A".into(),
                    additions: None,
                    deletions: None,
                    binary: false,
                    old_oid: ZERO_OID.into(),
                    new_oid: ZERO_OID.into(),
                });
            }
        }
        files
    } else {
        changed_files(root, Some(diff_left), target_ref)?
    };
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Compare {
        base: base.to_string(),
        target: target_ref.to_string(),
        mode,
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

    #[test]
    fn compare_deduplicates_deleted_then_recreated_untracked_file() {
        let root = std::env::temp_dir().join(format!("alder-compare-dedup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "original\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        git(&root, &["checkout", "-qb", "feat"]);
        git(&root, &["rm", "-q", "a.txt"]);
        git(&root, &["commit", "-qm", "delete a"]);
        // Recreate as untracked file on disk
        fs::write(root.join("a.txt"), "recreated\n").unwrap();

        let cmp = compare(&root, "main", None, true, CompareMode::MergeBase).unwrap();
        let hits: Vec<&CommitFile> = cmp.files.iter().filter(|f| f.path == "a.txt").collect();
        assert_eq!(hits.len(), 1, "should not emit duplicate entries for a.txt");
        assert_eq!(hits[0].status, "M");
        assert_ne!(hits[0].old_oid, ZERO_OID);
        assert_eq!(hits[0].new_oid, ZERO_OID);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn compare_supports_arbitrary_target_ref_range() {
        let root = std::env::temp_dir().join(format!("alder-compare-range-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "base\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        git(&root, &["checkout", "-qb", "feat-a"]);
        fs::write(root.join("only-a.txt"), "a\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "commit on a"]);
        git(&root, &["checkout", "-q", "main"]);
        git(&root, &["checkout", "-qb", "feat-b"]);
        fs::write(root.join("only-b.txt"), "b\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "commit on b"]);
        // Uncommitted edit on feat-b must NOT leak when comparing main -> feat-a
        fs::write(root.join("dirty.txt"), "wip\n").unwrap();

        let cmp = compare(&root, "main", Some("feat-a"), true, CompareMode::MergeBase).unwrap();
        assert_eq!(cmp.target, "feat-a");
        assert!(!cmp.with_uncommitted);
        assert_eq!(cmp.commits.len(), 1);
        assert_eq!(cmp.commits[0].subject, "commit on a");
        assert_eq!(
            cmp.files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            vec!["only-a.txt"]
        );

        // Direct two-dot tree compare between sibling branches includes differences from both sides
        let direct = compare(&root, "feat-b", Some("feat-a"), false, CompareMode::Direct).unwrap();
        assert_eq!(direct.mode, CompareMode::Direct);
        assert_eq!(
            direct
                .files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            vec!["only-a.txt", "only-b.txt"]
        );
        let _ = fs::remove_dir_all(&root);
    }
}

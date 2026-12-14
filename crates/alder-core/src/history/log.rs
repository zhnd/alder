//! The commit log behind the graph, and the history of selected lines (`git log -L`).

use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli, paths};

/// Which history the graph shows. `Current` matches VS Code's default.
#[derive(Debug, Clone, Copy, serde::Deserialize, Default, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum LogScope {
    /// HEAD plus its upstream.
    #[default]
    Current,
    /// All local branches.
    Local,
    /// Every ref (except stash).
    All,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct LogPage {
    pub commits: Vec<CommitSummary>,
    /// More commits exist after this page.
    pub more: bool,
    /// Upstream of the current branch, if any (`origin/main`).
    pub upstream: Option<String>,
}

pub(super) fn upstream(root: &Path) -> Option<String> {
    gitcli::run_string(
        root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .ok()
    .filter(|s| !s.is_empty())
}

/// Graph search (GitLens-style): message text, author, a path, or a commit id.
#[derive(Debug, Default, serde::Deserialize, ts_rs::TS)]
#[ts(export, optional_fields)]
pub struct LogFilter {
    /// Substring of the commit message (case-insensitive, fixed string).
    pub grep: Option<String>,
    /// Substring of the author name or email.
    pub author: Option<String>,
    /// Only commits touching this path (file or folder).
    pub path: Option<String>,
    /// Show just this commit (and nothing else).
    pub sha: Option<String>,
    /// Only this branch's history (overrides the scope).
    pub branch: Option<String>,
    /// Follow only first parents (`--first-parent`): a merge stays one commit
    /// and the commits it brought in are left out, so a long-lived branch
    /// reads as its own line of work. Not a search: it keeps the graph.
    pub first_parent: Option<bool>,
}

impl LogFilter {
    fn is_empty(&self) -> bool {
        [
            &self.grep,
            &self.author,
            &self.path,
            &self.sha,
            &self.branch,
        ]
        .iter()
        .all(|v| v.as_deref().is_none_or(str::is_empty))
    }
}

pub fn log(
    root: &Path,
    scope: LogScope,
    skip: usize,
    limit: usize,
    filter: &LogFilter,
) -> Result<LogPage> {
    let limit = limit.clamp(1, 2000);
    let up = upstream(root);
    if let Some(sha) = filter.sha.as_deref().filter(|s| !s.is_empty()) {
        let sha = check_sha(sha)?;
        let fmt = format!("--format={SUMMARY_FMT}");
        let out = gitcli::run_string(
            root,
            &["log", "--decorate=full", "-n", "1", &fmt, sha, "--"],
        )
        .map_err(|_| Error::NotFound(format!("commit {sha}")))?;
        return Ok(LogPage {
            commits: parse_summaries(&out),
            more: false,
            upstream: up,
        });
    }
    let (skip_s, n_s) = (
        format!("--skip={skip}"),
        format!("--max-count={}", limit + 1),
    );
    let first_parent = filter.first_parent == Some(true);
    let mut args = vec!["log", "--topo-order", "--decorate=full", &skip_s, &n_s];
    if first_parent {
        args.push("--first-parent");
    }
    let fmt = format!("--format={SUMMARY_FMT}");
    args.push(&fmt);
    let grep_arg;
    let author_arg;
    if !filter.is_empty() {
        args.extend(["--regexp-ignore-case", "--fixed-strings"]);
        if let Some(g) = filter.grep.as_deref().filter(|s| !s.is_empty()) {
            grep_arg = format!("--grep={g}");
            args.push(&grep_arg);
        }
        if let Some(a) = filter.author.as_deref().filter(|s| !s.is_empty()) {
            author_arg = format!("--author={a}");
            args.push(&author_arg);
        }
    }
    let branch = filter
        .branch
        .as_deref()
        .filter(|b| !b.is_empty())
        .map(check_ref)
        .transpose()?;
    match scope {
        _ if branch.is_some() => args.push(branch.unwrap_or_default()),
        LogScope::Current => {
            args.push("HEAD");
            if let Some(u) = up.as_deref() {
                args.push(u);
            }
        }
        LogScope::Local => args.extend(["HEAD", "--branches"]),
        LogScope::All => args.extend(["--exclude=refs/stash", "--all"]),
    }
    args.push("--");
    let path_arg;
    if let Some(p) = filter.path.as_deref().filter(|s| !s.is_empty()) {
        let clean = paths::normalize_rel(root, p)?;
        path_arg = format!(":(literal){clean}");
        args.push(&path_arg);
    }
    let out = gitcli::run_string(root, &args)?;
    let mut commits = parse_summaries(&out);
    if first_parent {
        // the merged-in parents are not listed: drop them, or the graph would draw lanes to nowhere
        for c in &mut commits {
            c.parents.truncate(1);
        }
    }
    let more = commits.len() > limit;
    commits.truncate(limit);
    Ok(LogPage {
        commits,
        more,
        upstream: up,
    })
}

/// Commits that changed lines `start..=end` of `path` (as the file is now),
/// following the lines through edits: WebStorm "Show History for Selection",
/// GitLens "Line History".
pub fn line_history(root: &Path, path: &str, start: u32, end: u32) -> Result<Vec<CommitSummary>> {
    let clean = paths::normalize_rel(root, path)?;
    if start == 0 || end < start {
        return Err(Error::BadRequest("invalid line range".into()));
    }
    let range = format!("-L{start},{end}:{clean}");
    let fmt = format!("--format={SUMMARY_FMT}");
    let out = gitcli::run_string(
        root,
        &[
            "log",
            "--no-patch",
            "--decorate=full",
            "--max-count=200",
            &fmt,
            &range,
            "HEAD",
        ],
    )?;
    Ok(parse_summaries(&out))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::process::Command;

    use super::*;

    fn git(root: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn first_parent_keeps_a_merge_as_one_commit() {
        let root = std::env::temp_dir().join(format!("alder-first-parent-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "a\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "base"]);
        git(&root, &["checkout", "-qb", "topic"]);
        for i in 0..3 {
            fs::write(root.join("b.txt"), format!("b{i}\n")).unwrap();
            git(&root, &["add", "."]);
            git(&root, &["commit", "-qm", &format!("topic {i}")]);
        }
        git(&root, &["checkout", "-q", "main"]);
        git(
            &root,
            &["merge", "-q", "--no-ff", "-m", "merge topic", "topic"],
        );

        let all = log(&root, LogScope::Current, 0, 100, &LogFilter::default()).unwrap();
        assert_eq!(all.commits.len(), 5);
        let filter = LogFilter {
            first_parent: Some(true),
            ..LogFilter::default()
        };
        let main = log(&root, LogScope::Current, 0, 100, &filter).unwrap();
        let subjects: Vec<&str> = main.commits.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["merge topic", "base"]);
        assert_eq!(main.commits[0].parents.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn utf8_case_insensitive_author_and_grep_search() {
        let root = std::env::temp_dir().join(format!("alder-utf8-log-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "1\n").unwrap();
        git(&root, &["add", "."]);
        let st = Command::new("git")
            .args([
                "-c",
                "user.name=Émile Zola",
                "-c",
                "user.email=emile@example.com",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "Fix Café rendering",
            ])
            .current_dir(&root)
            .status()
            .unwrap();
        assert!(st.success());

        let by_author = log(
            &root,
            LogScope::Current,
            0,
            10,
            &LogFilter {
                author: Some("émile".into()),
                ..LogFilter::default()
            },
        )
        .unwrap();
        assert_eq!(by_author.commits.len(), 1);

        let by_grep = log(
            &root,
            LogScope::Current,
            0,
            10,
            &LogFilter {
                grep: Some("café".into()),
                ..LogFilter::default()
            },
        )
        .unwrap();
        assert_eq!(by_grep.commits.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }
}

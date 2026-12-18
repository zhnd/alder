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

/// Graph search (GitLens / Fork / WebStorm style): message text, author, path,
/// diff content (pickaxe -S / -G), date range, branch, or commit id.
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
    /// Pickaxe literal diff content search (`git log -S<text>`).
    pub diff: Option<String>,
    /// Pickaxe regex diff content search (`git log -G<regex>`).
    pub diff_regex: Option<String>,
    /// Commits on or after this date/time expression (`git log --since=<expr>`).
    pub since: Option<String>,
    /// Commits on or before this date/time expression (`git log --until=<expr>`).
    pub until: Option<String>,
    /// Follow only first parents (`--first-parent`): a merge stays one commit
    /// and the commits it brought in are left out, so a long-lived branch
    /// reads as its own line of work. Not a search: it keeps the graph.
    pub first_parent: Option<bool>,
    /// Include stashes in `LogScope::All` so stash entries appear on their base commits.
    pub include_stashes: Option<bool>,
}

impl LogFilter {
    fn has_text_filter(&self) -> bool {
        [&self.grep, &self.author, &self.diff, &self.diff_regex]
            .iter()
            .any(|v| v.as_deref().is_some_and(|s| !s.is_empty()))
    }
}

fn check_date_expr(expr: &str) -> Result<&str> {
    let trimmed = expr.trim();
    let ok = !trimmed.is_empty()
        && !trimmed.starts_with('-')
        && trimmed.len() <= 64
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || " .:-_/T+".contains(c));
    if ok {
        Ok(trimmed)
    } else {
        Err(Error::BadRequest(format!("invalid date filter: {expr}")))
    }
}

pub fn log(
    root: &Path,
    scope: LogScope,
    skip: usize,
    limit: usize,
    filter: &LogFilter,
) -> Result<LogPage> {
    let has_diff = filter.diff.as_deref().is_some_and(|s| !s.is_empty());
    let has_diff_regex = filter.diff_regex.as_deref().is_some_and(|s| !s.is_empty());
    if has_diff && has_diff_regex {
        return Err(Error::BadRequest(
            "diff: and diff~: cannot be combined in the same search".into(),
        ));
    }
    let has_pickaxe = has_diff || has_diff_regex;
    // Cap pickaxe page size so 100k-commit monorepos return quickly instead of scanning endlessly.
    let limit = if has_pickaxe {
        limit.clamp(1, 50)
    } else {
        limit.clamp(1, 2000)
    };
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
    let diff_arg;
    let diff_regex_arg;
    let since_arg;
    let until_arg;
    if filter.has_text_filter() {
        args.push("--regexp-ignore-case");
        // `--fixed-strings` only applies to `--grep`/`--author` (never to `-G`), so always keep it on
        args.push("--fixed-strings");
        if let Some(g) = filter.grep.as_deref().filter(|s| !s.is_empty()) {
            grep_arg = format!("--grep={g}");
            args.push(&grep_arg);
        }
        if let Some(a) = filter.author.as_deref().filter(|s| !s.is_empty()) {
            author_arg = format!("--author={a}");
            args.push(&author_arg);
        }
        if let Some(d) = filter.diff.as_deref().filter(|s| !s.is_empty()) {
            diff_arg = format!("-S{d}");
            args.push(&diff_arg);
        }
        if let Some(dr) = filter.diff_regex.as_deref().filter(|s| !s.is_empty()) {
            diff_regex_arg = format!("-G{dr}");
            args.push(&diff_regex_arg);
        }
    }
    if let Some(s) = filter.since.as_deref().filter(|s| !s.is_empty()) {
        since_arg = format!("--since={}", check_date_expr(s)?);
        args.push(&since_arg);
    }
    if let Some(u) = filter.until.as_deref().filter(|s| !s.is_empty()) {
        until_arg = format!("--until={}", check_date_expr(u)?);
        args.push(&until_arg);
    }
    let branch = filter
        .branch
        .as_deref()
        .filter(|b| !b.is_empty())
        .map(check_ref)
        .transpose()?;
    let include_stashes = filter.include_stashes == Some(true);
    match scope {
        _ if branch.is_some() => args.push(branch.unwrap_or_default()),
        LogScope::Current => {
            args.push("HEAD");
            if let Some(u) = up.as_deref() {
                args.push(u);
            }
        }
        LogScope::Local => args.extend(["HEAD", "--branches"]),
        LogScope::All if include_stashes => args.push("--all"),
        LogScope::All => args.extend(["--exclude=refs/stash", "--all"]),
    }
    args.push("--");
    let path_arg;
    if let Some(p) = filter.path.as_deref().filter(|s| !s.is_empty()) {
        let clean = paths::normalize_rel(root, p)?;
        path_arg = format!(":(literal){clean}");
        args.push(&path_arg);
    }
    let out = gitcli::run_string(root, &args).map_err(|e| {
        if has_diff_regex {
            let msg = e.to_string();
            if msg.contains("invalid regex")
                || msg.contains("brackets")
                || msg.contains("repetition")
            {
                return Error::BadRequest(format!("invalid diff regex: {msg}"));
            }
        }
        e
    })?;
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

    #[test]
    fn pickaxe_diff_and_date_filters_find_matching_commits() {
        let root = std::env::temp_dir().join(format!("alder-pickaxe-log-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "alpha_token\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "first"]);
        fs::write(root.join("a.txt"), "alpha_token\nbeta_secret_42\n").unwrap();
        git(&root, &["commit", "-qam", "second"]);

        let by_diff = log(
            &root,
            LogScope::Current,
            0,
            50,
            &LogFilter {
                diff: Some("beta_secret_42".into()),
                ..LogFilter::default()
            },
        )
        .unwrap();
        assert_eq!(by_diff.commits.len(), 1);
        assert_eq!(by_diff.commits[0].subject, "second");

        let by_regex = log(
            &root,
            LogScope::Current,
            0,
            50,
            &LogFilter {
                diff_regex: Some("beta_.*_[0-9]+".into()),
                ..LogFilter::default()
            },
        )
        .unwrap();
        assert_eq!(by_regex.commits.len(), 1);
        assert_eq!(by_regex.commits[0].subject, "second");

        // Reject simultaneous -S and -G
        assert!(
            log(
                &root,
                LogScope::Current,
                0,
                10,
                &LogFilter {
                    diff: Some("a".into()),
                    diff_regex: Some("b".into()),
                    ..LogFilter::default()
                }
            )
            .is_err()
        );

        // Literal grep with regex metacharacters still works alongside diff_regex (-G)
        let combined = log(
            &root,
            LogScope::Current,
            0,
            10,
            &LogFilter {
                grep: Some("[unclosed".into()),
                diff_regex: Some("beta_.*_[0-9]+".into()),
                ..LogFilter::default()
            },
        )
        .unwrap();
        assert!(combined.commits.is_empty());

        // Reject option injection in date expressions
        assert!(
            log(
                &root,
                LogScope::Current,
                0,
                10,
                &LogFilter {
                    since: Some("--evil".into()),
                    ..LogFilter::default()
                }
            )
            .is_err()
        );
        let _ = fs::remove_dir_all(&root);
    }
}

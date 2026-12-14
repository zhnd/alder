//! Repository views: ref search, branches, tags, stashes, contributors, the upstream and the web URL.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli};

/// Above this many matched refs, fall back to a single prefix scan rather than
/// passing thousands of ref names on the command line.
const MAX_FILTERED_REF_ARGS: usize = 512;
/// Cap contributor log walks so 100k+ commit monorepos stay fast.
const MAX_CONTRIBUTOR_COMMITS: usize = 20_000;

/// Branches and tags matching `q` (11k refs in real repos: filtered here).
pub fn refs(root: &Path, q: &str, limit: usize) -> Result<Vec<RefLabel>> {
    let limit = limit.clamp(1, 200);
    let q = q.to_lowercase();
    let mut hits: Vec<RefLabel> = Vec::with_capacity(limit);

    if q.is_empty() {
        // Query buckets in display order (local -> remote -> tag) with `--count` so
        // repositories with 10k+ tags never pay to open tag objects when branches fill the page.
        for (prefix, extra) in [
            ("refs/heads", 0usize),
            ("refs/remotes", 16),
            ("refs/tags", 0),
        ] {
            if hits.len() >= limit {
                break;
            }
            let need = limit - hits.len();
            let count_arg = format!("--count={}", need + extra);
            let out = gitcli::run_string(
                root,
                &[
                    "for-each-ref",
                    "--sort=-committerdate",
                    &count_arg,
                    "--format=%(refname)",
                    prefix,
                ],
            )?;
            for label in out.lines().filter_map(classify_ref) {
                hits.push(label);
                if hits.len() >= limit {
                    break;
                }
            }
        }
        return Ok(hits);
    }

    // Non-empty query: scan ref names without sorting (reads packed-refs only, zero
    // object opens), filter by `q`, then sort/limit only the matched refs per bucket.
    let raw = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--format=%(refname)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    let (mut heads, mut remotes, mut tags) = (Vec::new(), Vec::new(), Vec::new());
    for line in raw.lines() {
        let Some(label) = classify_ref(line) else {
            continue;
        };
        if !label.name.to_lowercase().contains(&q) {
            continue;
        }
        match label.kind {
            RefKind::Branch | RefKind::Head => heads.push(line.to_string()),
            RefKind::Remote => remotes.push(line.to_string()),
            _ => tags.push(line.to_string()),
        }
    }

    for (prefix, bucket) in [
        ("refs/heads", heads),
        ("refs/remotes", remotes),
        ("refs/tags", tags),
    ] {
        if hits.len() >= limit || bucket.is_empty() {
            continue;
        }
        let need = limit - hits.len();
        if bucket.len() <= MAX_FILTERED_REF_ARGS {
            let count_arg = format!("--count={need}");
            let mut args = vec![
                "for-each-ref",
                "--sort=-committerdate",
                &count_arg,
                "--format=%(refname)",
            ];
            args.extend(bucket.iter().map(String::as_str));
            let out = gitcli::run_string(root, &args)?;
            for label in out.lines().filter_map(classify_ref) {
                hits.push(label);
                if hits.len() >= limit {
                    break;
                }
            }
        } else {
            let out = gitcli::run_string(
                root,
                &[
                    "for-each-ref",
                    "--sort=-committerdate",
                    "--format=%(refname)",
                    prefix,
                ],
            )?;
            for label in out
                .lines()
                .filter_map(classify_ref)
                .filter(|r| r.name.to_lowercase().contains(&q))
            {
                hits.push(label);
                if hits.len() >= limit {
                    break;
                }
            }
        }
    }
    Ok(hits)
}

/// "refs/heads/x" / "refs/remotes/o/x" / "refs/tags/x" -> label.
fn classify_ref(full: &str) -> Option<RefLabel> {
    let (kind, name) = if let Some(n) = full.strip_prefix("refs/heads/") {
        (RefKind::Branch, n)
    } else if let Some(n) = full.strip_prefix("refs/remotes/") {
        if n.ends_with("/HEAD") {
            return None;
        }
        (RefKind::Remote, n)
    } else {
        (RefKind::Tag, full.strip_prefix("refs/tags/")?)
    };
    Some(RefLabel {
        name: name.to_string(),
        kind,
    })
}

/// Web URL of `origin` (https), for "open commit on GitHub / GitLab / CNB".
pub fn remote_web(root: &Path) -> Option<String> {
    let url = gitcli::run_string(root, &["remote", "get-url", "origin"]).ok()?;
    let url = url.trim().trim_end_matches(".git");
    let web = if let Some(rest) = url.strip_prefix("git@") {
        // git@host:owner/repo
        let (host, path) = rest.split_once(':')?;
        format!("https://{host}/{path}")
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        let rest = rest.split_once('@').map_or(rest, |(_, r)| r);
        let (host, path) = rest.split_once('/')?;
        let host = host.split(':').next()?;
        format!("https://{host}/{path}")
    } else if url.starts_with("https://") || url.starts_with("http://") {
        // drop credentials
        let (scheme, rest) = url.split_once("://")?;
        let rest = rest.split_once('@').map_or(rest, |(_, r)| r);
        format!("{scheme}://{rest}")
    } else {
        return None;
    };
    Some(web)
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct BranchInfo {
    pub name: String,
    pub sha: String,
    pub upstream: Option<String>,
    pub ahead: u64,
    pub behind: u64,
    /// The upstream branch was deleted on the remote.
    pub gone: bool,
    pub time: i64,
    pub subject: String,
    pub author: String,
    /// Checked out in this worktree.
    pub current: bool,
    /// Checked out in some worktree (path).
    pub worktree: Option<String>,
}

const BRANCH_FMT: &str = "--format=%(refname:short)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(committerdate:unix)%1f%(contents:subject)%1f%(authorname)%1f%(HEAD)%1f%(worktreepath)";

fn parse_branches(out: &str) -> Vec<BranchInfo> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split('\x1f').collect();
            if f.len() < 9 {
                return None;
            }
            let (mut ahead, mut behind) = (0, 0);
            for part in f[3].split(", ") {
                if let Some(n) = part.strip_prefix("ahead ") {
                    ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix("behind ") {
                    behind = n.parse().unwrap_or(0);
                }
            }
            Some(BranchInfo {
                name: f[0].to_string(),
                sha: f[1].to_string(),
                upstream: Some(f[2].to_string()).filter(|s| !s.is_empty()),
                ahead,
                behind,
                gone: f[3] == "gone",
                time: f[4].parse().unwrap_or(0),
                subject: f[5].to_string(),
                author: f[6].to_string(),
                current: f[7] == "*",
                worktree: Some(f[8].to_string()).filter(|s| !s.is_empty()),
            })
        })
        .collect()
}

/// Local branches matching `q`, most recently committed first (with ahead /
/// behind upstream), capped at `limit` with the total match count returned.
/// The currently checked-out branch is always pinned into the result when it
/// matches `q`, even if it is older than the top `limit` branches.
pub fn branches(root: &Path, q: &str, limit: usize) -> Result<(Vec<BranchInfo>, usize)> {
    let limit = limit.clamp(1, 500);
    let q = q.to_lowercase();
    let names = gitcli::run_string(root, &["for-each-ref", "--format=%(refname)", "refs/heads"])?;
    let matched: Vec<String> = names
        .lines()
        .filter(|full| {
            let Some(short) = full.strip_prefix("refs/heads/") else {
                return false;
            };
            q.is_empty() || short.to_lowercase().contains(&q)
        })
        .map(str::to_string)
        .collect();
    let total = matched.len();
    if total == 0 {
        return Ok((Vec::new(), 0));
    }

    let mut page = if q.is_empty() {
        let count_arg = format!("--count={limit}");
        let out = gitcli::run_string(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                &count_arg,
                BRANCH_FMT,
                "refs/heads",
            ],
        )?;
        parse_branches(&out)
    } else if matched.len() <= MAX_FILTERED_REF_ARGS {
        let count_arg = format!("--count={limit}");
        let mut args = vec![
            "for-each-ref",
            "--sort=-committerdate",
            &count_arg,
            BRANCH_FMT,
        ];
        args.extend(matched.iter().map(String::as_str));
        let out = gitcli::run_string(root, &args)?;
        parse_branches(&out)
    } else {
        let out = gitcli::run_string(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                BRANCH_FMT,
                "refs/heads",
            ],
        )?;
        parse_branches(&out)
            .into_iter()
            .filter(|b| b.name.to_lowercase().contains(&q))
            .take(limit)
            .collect()
    };

    // Ensure the checked-out HEAD branch is never dropped by `--count` when it matches `q`.
    if let Some(pos) = page.iter().position(|b| b.current) {
        if pos > 0 {
            let cur = page.remove(pos);
            page.insert(0, cur);
        }
    } else if let Ok(head_ref) = gitcli::run_string(root, &["symbolic-ref", "-q", "HEAD"])
        && let Some(short) = head_ref.strip_prefix("refs/heads/")
        && (q.is_empty() || short.to_lowercase().contains(&q))
        && let Ok(out) = gitcli::run_string(root, &["for-each-ref", BRANCH_FMT, &head_ref])
        && let Some(cur) = parse_branches(&out).into_iter().next()
    {
        page.insert(0, cur);
        page.truncate(limit);
    }

    Ok((page, total))
}

/// Remote branches matching `q`, most recent first (thousands in real repos).
pub fn remote_branches(root: &Path, q: &str, limit: usize) -> Result<(Vec<BranchInfo>, usize)> {
    let limit = limit.clamp(1, 500);
    let q = q.to_lowercase();
    // List ref names first (zero object opens) to compute total and narrow matches.
    let names = gitcli::run_string(
        root,
        &["for-each-ref", "--format=%(refname)", "refs/remotes"],
    )?;
    let mut matched = Vec::new();
    let mut skipped_head = 0usize;
    for full in names.lines() {
        let Some(short) = full.strip_prefix("refs/remotes/") else {
            continue;
        };
        if short.ends_with("/HEAD") || !short.contains('/') {
            skipped_head += 1;
            continue;
        }
        if q.is_empty() || short.to_lowercase().contains(&q) {
            matched.push(full.to_string());
        }
    }
    let total = matched.len();
    if total == 0 {
        return Ok((Vec::new(), 0));
    }
    if q.is_empty() {
        let count_arg = format!("--count={}", limit + skipped_head);
        let out = gitcli::run_string(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                &count_arg,
                BRANCH_FMT,
                "refs/remotes",
            ],
        )?;
        let page: Vec<BranchInfo> = parse_branches(&out)
            .into_iter()
            .filter(|b| !b.name.ends_with("/HEAD") && b.name.contains('/'))
            .take(limit)
            .collect();
        return Ok((page, total));
    }
    if matched.len() <= MAX_FILTERED_REF_ARGS {
        let count_arg = format!("--count={limit}");
        let mut args = vec![
            "for-each-ref",
            "--sort=-committerdate",
            &count_arg,
            BRANCH_FMT,
        ];
        args.extend(matched.iter().map(String::as_str));
        let out = gitcli::run_string(root, &args)?;
        return Ok((parse_branches(&out), total));
    }
    let out = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            BRANCH_FMT,
            "refs/remotes",
        ],
    )?;
    let page: Vec<BranchInfo> = parse_branches(&out)
        .into_iter()
        .filter(|b| !b.name.ends_with("/HEAD") && b.name.contains('/'))
        .filter(|b| b.name.to_lowercase().contains(&q))
        .take(limit)
        .collect();
    Ok((page, total))
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct TagInfo {
    pub name: String,
    /// The commit the tag points at.
    pub sha: String,
    pub time: i64,
    pub subject: String,
    pub annotated: bool,
}

const TAG_FMT: &str = "--format=%(refname:short)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:unix)%1f%(contents:subject)";

fn parse_tags(out: &str) -> Vec<TagInfo> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split('\x1f').collect();
            if f.len() < 5 {
                return None;
            }
            let annotated = !f[2].is_empty();
            Some(TagInfo {
                name: f[0].to_string(),
                sha: if annotated { f[2] } else { f[1] }.to_string(),
                time: f[3].parse().unwrap_or(0),
                subject: f[4].to_string(),
                annotated,
            })
        })
        .collect()
}

pub fn tags(root: &Path, q: &str, limit: usize) -> Result<(Vec<TagInfo>, usize)> {
    let limit = limit.clamp(1, 500);
    let q = q.to_lowercase();
    let names = gitcli::run_string(root, &["for-each-ref", "--format=%(refname)", "refs/tags"])?;
    let matched: Vec<String> = names
        .lines()
        .filter(|full| {
            let Some(short) = full.strip_prefix("refs/tags/") else {
                return false;
            };
            q.is_empty() || short.to_lowercase().contains(&q)
        })
        .map(str::to_string)
        .collect();
    let total = matched.len();
    if total == 0 {
        return Ok((Vec::new(), 0));
    }
    if q.is_empty() {
        let count_arg = format!("--count={limit}");
        let out = gitcli::run_string(
            root,
            &[
                "for-each-ref",
                "--sort=-creatordate",
                &count_arg,
                TAG_FMT,
                "refs/tags",
            ],
        )?;
        return Ok((parse_tags(&out), total));
    }
    if matched.len() <= MAX_FILTERED_REF_ARGS {
        let count_arg = format!("--count={limit}");
        let mut args = vec!["for-each-ref", "--sort=-creatordate", &count_arg, TAG_FMT];
        args.extend(matched.iter().map(String::as_str));
        let out = gitcli::run_string(root, &args)?;
        return Ok((parse_tags(&out), total));
    }
    let out = gitcli::run_string(
        root,
        &["for-each-ref", "--sort=-creatordate", TAG_FMT, "refs/tags"],
    )?;
    let page: Vec<TagInfo> = parse_tags(&out)
        .into_iter()
        .filter(|t| t.name.to_lowercase().contains(&q))
        .take(limit)
        .collect();
    Ok((page, total))
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct StashInfo {
    /// stash@{n}
    pub name: String,
    /// The stash commit; its first parent is the base, so commit views work on it.
    pub sha: String,
    pub message: String,
    pub time: i64,
}

pub fn stashes(root: &Path) -> Result<Vec<StashInfo>> {
    let out = gitcli::run_string(root, &["stash", "list", "--format=%gd%x1f%H%x1f%gs%x1f%ct"])?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split('\x1f').collect();
            (f.len() >= 4).then(|| StashInfo {
                name: f[0].to_string(),
                sha: f[1].to_string(),
                message: f[2].to_string(),
                time: f[3].parse().unwrap_or(0),
            })
        })
        .collect())
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Contributor {
    pub name: String,
    pub email: String,
    pub commits: u64,
    pub first: i64,
    pub last: i64,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Contributors {
    pub items: Vec<Contributor>,
    /// True when the branch history exceeded `limit` commits and only the most
    /// recent `limit` commits were counted.
    pub truncated: bool,
    /// Maximum number of commits scanned.
    pub limit: usize,
}

/// Authors of the current branch's history (mailmap applied), most commits first.
pub fn contributors(root: &Path, days: Option<u32>) -> Result<Contributors> {
    contributors_limited(root, days, MAX_CONTRIBUTOR_COMMITS)
}

fn contributors_limited(root: &Path, days: Option<u32>, limit: usize) -> Result<Contributors> {
    let limit = limit.max(1);
    let since = days.map(|d| format!("--since={d}.days"));
    let max_count = format!("--max-count={}", limit + 1);
    let mut args = vec![
        "log",
        "--use-mailmap",
        &max_count,
        "--format=%aN%x1f%aE%x1f%at",
    ];
    if let Some(s) = since.as_deref() {
        args.push(s);
    }
    args.extend(["HEAD", "--"]);
    let out = gitcli::run_string(root, &args)?;
    let mut by: HashMap<String, Contributor> = HashMap::new();
    let mut seen = 0usize;
    let mut truncated = false;
    for l in out.lines() {
        let f: Vec<&str> = l.split('\x1f').collect();
        if f.len() < 3 {
            continue;
        }
        if seen >= limit {
            truncated = true;
            break;
        }
        seen += 1;
        let t: i64 = f[2].parse().unwrap_or(0);
        let key = f[1].to_lowercase();
        let c = by.entry(key).or_insert_with(|| Contributor {
            name: f[0].to_string(),
            email: f[1].to_string(),
            commits: 0,
            first: t,
            last: t,
        });
        c.commits += 1;
        c.first = c.first.min(t);
        c.last = c.last.max(t);
    }
    let mut items: Vec<Contributor> = by.into_values().collect();
    items.sort_by(|a, b| b.commits.cmp(&a.commits).then(b.last.cmp(&a.last)));
    Ok(Contributors {
        items,
        truncated,
        limit,
    })
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct UpstreamStatus {
    pub upstream: String,
    /// Local commits not pushed / upstream commits not pulled.
    pub ahead: u64,
    pub behind: u64,
}

pub fn upstream_status(root: &Path) -> Option<UpstreamStatus> {
    let up = upstream(root)?;
    let counts = gitcli::run_string(
        root,
        &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
    )
    .ok()?;
    let mut n = counts
        .split_whitespace()
        .map(|x| x.parse::<u64>().unwrap_or(0));
    let behind = n.next()?;
    let ahead = n.next()?;
    Some(UpstreamStatus {
        upstream: up,
        ahead,
        behind,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn git(root: &Path, args: &[&str]) {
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
    }

    #[test]
    fn refs_and_tags_support_empty_and_filtered_queries() {
        let root = std::env::temp_dir().join(format!("alder-repo-refs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        fs::write(root.join("a.txt"), "1\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "init"]);
        git(&root, &["branch", "feat/login"]);
        git(&root, &["tag", "v1.0.0"]);
        git(&root, &["tag", "-a", "v2.0.0", "-m", "release 2"]);

        let all_refs = refs(&root, "", 10).unwrap();
        assert_eq!(all_refs.len(), 4);
        assert!(matches!(all_refs[0].kind, RefKind::Branch));
        assert!(matches!(all_refs[1].kind, RefKind::Branch));
        assert!(matches!(all_refs[2].kind, RefKind::Tag));

        let filtered = refs(&root, "login", 10).unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].name, "feat/login");

        let (all_tags, total) = tags(&root, "", 1).unwrap();
        assert_eq!(total, 2);
        assert_eq!(all_tags.len(), 1);

        let (v2_tags, v2_total) = tags(&root, "v2", 10).unwrap();
        assert_eq!(v2_total, 1);
        assert_eq!(v2_tags[0].name, "v2.0.0");
        assert!(v2_tags[0].annotated);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn local_branches_return_total_support_search_and_pin_head() {
        let root =
            std::env::temp_dir().join(format!("alder-local-branches-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "old-main"]);
        fs::write(root.join("a.txt"), "1\n").unwrap();
        git(&root, &["add", "."]);
        let commit_at = |msg: &str, ts: &str| {
            let st = Command::new("git")
                .args([
                    "-c",
                    "user.name=t",
                    "-c",
                    "user.email=t@t",
                    "-c",
                    "commit.gpgsign=false",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    msg,
                ])
                .env("GIT_AUTHOR_DATE", ts)
                .env("GIT_COMMITTER_DATE", ts)
                .current_dir(&root)
                .status()
                .unwrap();
            assert!(st.success());
        };
        commit_at("oldest", "1700000000 +0000");
        git(&root, &["checkout", "-qb", "newer-1"]);
        commit_at("newer 1", "1700000100 +0000");
        git(&root, &["checkout", "-qb", "newer-2"]);
        commit_at("newer 2", "1700000200 +0000");
        // Check out the oldest branch so it falls outside `--count=2` by committerdate
        git(&root, &["checkout", "-q", "old-main"]);

        let (page, total) = branches(&root, "", 2).unwrap();
        assert_eq!(total, 3);
        assert_eq!(page.len(), 2);
        assert_eq!(page[0].name, "old-main");
        assert!(page[0].current);
        assert_eq!(page[1].name, "newer-2");

        // Searching finds branches outside the top page
        let (found, found_total) = branches(&root, "newer-1", 10).unwrap();
        assert_eq!(found_total, 1);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "newer-1");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn contributors_reports_truncation_when_history_exceeds_limit() {
        let root = std::env::temp_dir().join(format!("alder-contrib-cap-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        for i in 1..=3 {
            fs::write(root.join("a.txt"), format!("{i}\n")).unwrap();
            git(&root, &["add", "."]);
            git(&root, &["commit", "-qm", &format!("c{i}")]);
        }

        let capped = contributors_limited(&root, None, 2).unwrap();
        assert!(capped.truncated);
        assert_eq!(capped.limit, 2);
        assert_eq!(capped.items[0].commits, 2);

        let full = contributors_limited(&root, None, 5).unwrap();
        assert!(!full.truncated);
        assert_eq!(full.limit, 5);
        assert_eq!(full.items[0].commits, 3);

        let _ = fs::remove_dir_all(&root);
    }
}

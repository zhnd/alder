//! Repository views: ref search, branches, tags, stashes, contributors, the upstream and the web URL.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli};

/// Branches and tags matching `q` (11k refs in real repos: filtered here).
pub fn refs(root: &Path, q: &str, limit: usize) -> Result<Vec<RefLabel>> {
    let out = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    let q = q.to_lowercase();
    let mut hits: Vec<RefLabel> = out
        .lines()
        .filter_map(classify_ref)
        .filter(|r| q.is_empty() || r.name.to_lowercase().contains(&q))
        .collect();
    // local branches first, then remote, then tags; recency kept within each
    hits.sort_by_key(|r| match r.kind {
        RefKind::Branch | RefKind::Head => 0,
        RefKind::Remote => 1,
        _ => 2,
    });
    hits.truncate(limit.clamp(1, 200));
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

/// Local branches, most recently committed first (with ahead / behind upstream).
pub fn branches(root: &Path) -> Result<Vec<BranchInfo>> {
    let out = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            BRANCH_FMT,
            "refs/heads",
        ],
    )?;
    Ok(parse_branches(&out))
}

/// Remote branches matching `q`, most recent first (thousands in real repos).
pub fn remote_branches(root: &Path, q: &str, limit: usize) -> Result<(Vec<BranchInfo>, usize)> {
    let out = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            BRANCH_FMT,
            "refs/remotes",
        ],
    )?;
    let q = q.to_lowercase();
    let all: Vec<BranchInfo> = parse_branches(&out)
        .into_iter()
        .filter(|b| !b.name.ends_with("/HEAD") && b.name.contains('/'))
        .filter(|b| q.is_empty() || b.name.to_lowercase().contains(&q))
        .collect();
    let total = all.len();
    Ok((all.into_iter().take(limit.clamp(1, 500)).collect(), total))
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

pub fn tags(root: &Path, q: &str, limit: usize) -> Result<(Vec<TagInfo>, usize)> {
    let out = gitcli::run_string(
        root,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            "--format=%(refname:short)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:unix)%1f%(contents:subject)",
            "refs/tags",
        ],
    )?;
    let q = q.to_lowercase();
    let all: Vec<TagInfo> = out
        .lines()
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
        .filter(|t| q.is_empty() || t.name.to_lowercase().contains(&q))
        .collect();
    let total = all.len();
    Ok((all.into_iter().take(limit.clamp(1, 500)).collect(), total))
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

/// Authors of the current branch's history (mailmap applied), most commits first.
pub fn contributors(root: &Path, days: Option<u32>) -> Result<Vec<Contributor>> {
    let since = days.map(|d| format!("--since={d}.days"));
    let mut args = vec!["log", "--use-mailmap", "--format=%aN%x1f%aE%x1f%at"];
    if let Some(s) = since.as_deref() {
        args.push(s);
    }
    args.extend(["HEAD", "--"]);
    let out = gitcli::run_string(root, &args)?;
    let mut by: HashMap<String, Contributor> = HashMap::new();
    for l in out.lines() {
        let f: Vec<&str> = l.split('\x1f').collect();
        if f.len() < 3 {
            continue;
        }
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
    let mut list: Vec<Contributor> = by.into_values().collect();
    list.sort_by(|a, b| b.commits.cmp(&a.commits).then(b.last.cmp(&a.last)));
    Ok(list)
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

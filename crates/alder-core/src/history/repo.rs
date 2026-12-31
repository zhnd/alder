//! Repository summary views: stashes, contributors, upstream ahead/behind, and remote web URL.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli};

/// Cap contributor log walks so 100k+ commit monorepos stay fast.
const MAX_CONTRIBUTOR_COMMITS: usize = 20_000;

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
        // drop credentials only within the authority segment before the first '/'
        let (scheme, rest) = url.split_once("://")?;
        let cleaned = match rest.find('/') {
            Some(slash) => {
                let (authority, tail) = rest.split_at(slash);
                let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
                format!("{host}{tail}")
            }
            None => rest.rsplit_once('@').map_or(rest, |(_, h)| h).to_string(),
        };
        format!("{scheme}://{cleaned}")
    } else {
        return None;
    };
    Some(web)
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
pub struct ReflogEntry {
    /// e.g. `HEAD@{0}`
    pub selector: String,
    pub sha: String,
    /// e.g. `commit: ...`, `checkout: moving from ...`, `rebase (finish): ...`
    pub action: String,
    pub time: i64,
}

/// Recent HEAD reflog entries, read-only (capped for safety).
pub fn reflog(root: &Path, limit: usize) -> Result<Vec<ReflogEntry>> {
    let n = limit.clamp(1, 500).to_string();
    // `--date=unix` emits `HEAD@{<unix_ts>}` in `%gd`, giving the real reflog action timestamp
    // rather than the target commit's committer date. Free-text `%gs` goes last with `splitn(4)`.
    let out = match gitcli::run_string(
        root,
        &[
            "reflog",
            "--date=unix",
            "--format=%gd%x1f%H%x1f%ct%x1f%gs",
            "-n",
            &n,
        ],
    ) {
        Ok(s) => s,
        // Empty repo / unborn HEAD / reflog disabled: return empty cleanly
        Err(_) => return Ok(Vec::new()),
    };
    Ok(out
        .lines()
        .enumerate()
        .filter_map(|(idx, l)| {
            let f: Vec<&str> = l.splitn(4, '\x1f').collect();
            if f.len() < 4 {
                return None;
            }
            let reflog_ts = f[0]
                .strip_prefix("HEAD@{")
                .and_then(|s| s.strip_suffix('}'))
                .and_then(|s| s.parse::<i64>().ok());
            let time = reflog_ts.unwrap_or_else(|| f[2].parse().unwrap_or(0));
            Some(ReflogEntry {
                selector: format!("HEAD@{{{idx}}}"),
                sha: f[1].to_string(),
                action: f[3].to_string(),
                time,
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

        let entries = reflog(&root, 20).unwrap();
        assert!(entries.len() >= 3);
        assert_eq!(entries[0].selector, "HEAD@{0}");
        assert!(entries[0].action.contains("c3"));

        let _ = fs::remove_dir_all(&root);
    }
}

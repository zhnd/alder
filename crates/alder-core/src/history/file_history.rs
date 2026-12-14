//! A file's history, following renames.

use std::path::Path;

use serde::Serialize;

use super::*;
use crate::{Result, gitcli, paths};

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FileHistoryEntry {
    #[serde(flatten)]
    pub commit: CommitSummary,
    /// The file's path in this commit (differs from today's path before a rename).
    pub path: String,
    pub status: String,
}

pub fn file_history(
    root: &Path,
    path: &str,
    skip: usize,
    limit: usize,
) -> Result<(Vec<FileHistoryEntry>, bool)> {
    let clean = paths::normalize_rel(root, path)?;
    let pathspec = format!(":(literal){clean}");
    let limit = limit.clamp(1, 1000);
    let fmt = format!("--format={RS}{SUMMARY_FMT}");
    let (skip_s, n_s) = (
        format!("--skip={skip}"),
        format!("--max-count={}", limit + 1),
    );
    let out = gitcli::run_string(
        root,
        &[
            "log",
            "--follow",
            "-M",
            "--decorate=full",
            "--name-status",
            &skip_s,
            &n_s,
            &fmt,
            "HEAD",
            "--",
            &pathspec,
        ],
    )?;
    let mut entries = Vec::new();
    // each record: RS <summary> RS \n\n<status>\t<path>[\t<new path>]
    // output starts with RS, so the first split piece is empty
    let pieces: Vec<&str> = out.split(RS).skip(1).collect();
    for chunk in pieces.chunks(2).filter(|c| c.len() == 2) {
        let (head, files) = (chunk[0], chunk[1]);
        let Some(commit) = parse_summaries(&format!("{head}{RS}")).pop() else {
            continue;
        };
        let (status, file_path) = match files.lines().find(|l| !l.trim().is_empty()) {
            Some(line) => {
                let cols: Vec<&str> = line.split('\t').collect();
                let st = cols
                    .first()
                    .filter(|s| !s.is_empty())
                    .map_or("M", |s| &s[..1])
                    .to_string();
                let fp = cols
                    .last()
                    .copied()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&clean)
                    .to_string();
                (st, fp)
            }
            None => ("M".to_string(), clean.clone()),
        };
        entries.push(FileHistoryEntry {
            commit,
            path: file_path,
            status,
        });
    }
    let more = entries.len() > limit;
    entries.truncate(limit);
    Ok((entries, more))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    #[test]
    fn bracket_path_returns_history() {
        let dir = std::env::temp_dir().join(format!("alder-fhist-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("app/users/[id]")).unwrap();
        let git = |args: &[&str]| {
            let st = Command::new("git")
                .current_dir(&dir)
                .args(args)
                .status()
                .unwrap();
            assert!(st.success(), "git {args:?} failed");
        };
        git(&["init", "-q"]);
        fs::write(dir.join("app/users/[id]/page.tsx"), "export default 1;\n").unwrap();
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "add route",
        ]);
        let (entries, more) = file_history(&dir, "app/users/[id]/page.tsx", 0, 20).unwrap();
        assert!(!more);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, "app/users/[id]/page.tsx");
        let _ = fs::remove_dir_all(&dir);
    }
}

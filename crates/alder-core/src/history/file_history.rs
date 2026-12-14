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
    paths::join(root, path)?;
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
            path,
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
        let line = files.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        let cols: Vec<&str> = line.split('\t').collect();
        let status = cols
            .first()
            .map_or("M", |s| &s[..1.min(s.len())])
            .to_string();
        let file_path = cols.last().copied().unwrap_or(path).to_string();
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
